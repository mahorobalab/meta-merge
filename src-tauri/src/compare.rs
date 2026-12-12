use ignore::WalkBuilder;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Instant, UNIX_EPOCH};

const FIRST_CHUNK_BYTES: usize = 8 * 1024;
const STREAM_BUF_BYTES: usize = 64 * 1024;

pub const DEFAULT_IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".wrangler",
    ".DS_Store",
    "Thumbs.db",
];

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeScannedEntry {
    pub path: String,
    pub name: String,
    pub full_path: String,
    pub size: u64,
    pub last_modified: u64,
    pub hash: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CompareStats {
    pub total_pairs: usize,
    pub short_circuited_by_size: usize,
    pub short_circuited_by_chunk: usize,
    pub hashed_pairs: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeDirectoryCompareResult {
    pub left_entries: Vec<NativeScannedEntry>,
    pub right_entries: Vec<NativeScannedEntry>,
    pub elapsed_ms: u64,
    pub stats: CompareStats,
}

pub fn metadata_modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Computes a streaming BLAKE3 hash without loading the entire file into memory.
pub fn compute_file_blake3(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open {}: {}", path.display(), e))?;
    let mut reader = BufReader::with_capacity(STREAM_BUF_BYTES, file);
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; STREAM_BUF_BYTES];

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {}: {}", path.display(), e))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }

    Ok(hasher.finalize().to_hex().to_string())
}

fn should_ignore_relative_path(rel_path: &str, custom_patterns: &[String]) -> bool {
    let parts: Vec<&str> = rel_path.split('/').collect();
    for segment in &parts {
        if DEFAULT_IGNORED_DIRS.contains(segment) {
            return true;
        }
    }
    for pattern in custom_patterns {
        let trimmed = pattern.trim();
        if trimmed.is_empty() {
            continue;
        }
        if rel_path == trimmed
            || parts.iter().any(|p| *p == trimmed)
            || rel_path.contains(trimmed)
        {
            return true;
        }
    }
    false
}

/// Walks a directory and collects file metadata without reading file contents.
fn walk_metadata(root_path: &Path, ignore_patterns: &[String]) -> Result<Vec<NativeScannedEntry>, String> {
    if !root_path.exists() {
        return Err(format!("Directory does not exist: {}", root_path.display()));
    }

    let mut paths: Vec<(String, PathBuf)> = Vec::new();
    let walker = WalkBuilder::new(root_path)
        .hidden(false)
        .git_ignore(true)
        .git_global(false)
        .git_exclude(true)
        .build();

    for entry in walker.flatten() {
        let path = entry.path();
        if path == root_path || !path.is_file() {
            continue;
        }
        let rel = match path.strip_prefix(root_path) {
            Ok(p) => p.to_string_lossy().replace('\\', "/"),
            Err(_) => continue,
        };
        if should_ignore_relative_path(&rel, ignore_patterns) {
            continue;
        }
        paths.push((rel, path.to_path_buf()));
    }

    let mut entries: Vec<NativeScannedEntry> = paths
        .into_par_iter()
        .filter_map(|(rel, full)| {
            let meta = fs::metadata(&full).ok()?;
            let name = full
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| rel.clone());
            Some(NativeScannedEntry {
                path: rel,
                name,
                full_path: full.to_string_lossy().to_string(),
                size: meta.len(),
                last_modified: metadata_modified_ms(&meta),
                hash: None,
            })
        })
        .collect();

    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

/// Scans a single directory in parallel with optional streaming BLAKE3 hashing.
pub fn scan_directory_impl(
    root_path: &Path,
    ignore_patterns: &[String],
    compute_hashes: bool,
) -> Result<Vec<NativeScannedEntry>, String> {
    let mut entries = walk_metadata(root_path, ignore_patterns)?;
    if compute_hashes {
        entries.par_iter_mut().for_each(|entry| {
            entry.hash = compute_file_blake3(Path::new(&entry.full_path)).ok();
        });
    }
    Ok(entries)
}

enum PairComparison {
    Identical(String),
    ChunkMismatch,
    HashMismatch(String, String),
}

/// Compares two equal-size files using a fast first-8KB short-circuit before streaming BLAKE3.
fn compare_equal_size_files(left_path: &Path, right_path: &Path, size: u64) -> Result<PairComparison, String> {
    let mut left_file = File::open(left_path)
        .map_err(|e| format!("Failed to open {}: {}", left_path.display(), e))?;
    let mut right_file = File::open(right_path)
        .map_err(|e| format!("Failed to open {}: {}", right_path.display(), e))?;

    let mut left_head = [0u8; FIRST_CHUNK_BYTES];
    let mut right_head = [0u8; FIRST_CHUNK_BYTES];

    let n_left = left_file
        .read(&mut left_head)
        .map_err(|e| format!("Failed to read {}: {}", left_path.display(), e))?;
    let n_right = right_file
        .read(&mut right_head)
        .map_err(|e| format!("Failed to read {}: {}", right_path.display(), e))?;

    if n_left != n_right || left_head[..n_left] != right_head[..n_right] {
        return Ok(PairComparison::ChunkMismatch);
    }

    // Entire file fit in the first 8KB chunk and matched byte-for-byte
    if (n_left as u64) >= size {
        let hash = blake3::hash(&left_head[..n_left]).to_hex().to_string();
        return Ok(PairComparison::Identical(hash));
    }

    // Stream remaining bytes in parallel-friendly 64KB chunks
    let mut left_hasher = blake3::Hasher::new();
    let mut right_hasher = blake3::Hasher::new();
    left_hasher.update(&left_head[..n_left]);
    right_hasher.update(&right_head[..n_right]);

    let mut left_reader = BufReader::with_capacity(STREAM_BUF_BYTES, left_file);
    let mut right_reader = BufReader::with_capacity(STREAM_BUF_BYTES, right_file);
    let mut buf = [0u8; STREAM_BUF_BYTES];

    loop {
        let n = left_reader
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {}: {}", left_path.display(), e))?;
        if n == 0 {
            break;
        }
        left_hasher.update(&buf[..n]);
    }

    loop {
        let n = right_reader
            .read(&mut buf)
            .map_err(|e| format!("Failed to read {}: {}", right_path.display(), e))?;
        if n == 0 {
            break;
        }
        right_hasher.update(&buf[..n]);
    }

    let left_hex = left_hasher.finalize().to_hex().to_string();
    let right_hex = right_hasher.finalize().to_hex().to_string();

    if left_hex == right_hex {
        Ok(PairComparison::Identical(left_hex))
    } else {
        Ok(PairComparison::HashMismatch(left_hex, right_hex))
    }
}

/// Multi-stage short-circuit parallel directory comparison:
/// Stage 1: Parallel metadata walk (`rayon::join` + `ignore`)
/// Stage 2: Size / optional mtime short-circuit (0 file reads)
/// Stage 3: Parallel first-8KB chunk + streaming BLAKE3 only on equal-size pairs
pub fn compare_directories_impl(
    left_root: &Path,
    right_root: &Path,
    ignore_patterns: &[String],
    fast_metadata_mode: bool,
) -> Result<NativeDirectoryCompareResult, String> {
    let started = Instant::now();

    let (left_res, right_res) = rayon::join(
        || walk_metadata(left_root, ignore_patterns),
        || walk_metadata(right_root, ignore_patterns),
    );

    let mut left_entries = left_res?;
    let mut right_entries = right_res?;

    let right_index: HashMap<String, usize> = right_entries
        .iter()
        .enumerate()
        .map(|(idx, e)| (e.path.clone(), idx))
        .collect();

    let short_circuited_by_size = AtomicUsize::new(0);
    let short_circuited_by_chunk = AtomicUsize::new(0);
    let hashed_pairs = AtomicUsize::new(0);

    // Identify common pairs
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    for (l_idx, l_entry) in left_entries.iter().enumerate() {
        if let Some(&r_idx) = right_index.get(&l_entry.path) {
            pairs.push((l_idx, r_idx));
        }
    }

    let total_pairs = pairs.len();

    // Evaluate all common pairs in parallel without mutating vectors concurrently
    let pair_hashes: Vec<(usize, usize, Option<String>, Option<String>)> = pairs
        .into_par_iter()
        .map(|(l_idx, r_idx)| {
            let l = &left_entries[l_idx];
            let r = &right_entries[r_idx];

            // Stage 2a: Different file sizes -> guaranteed modified (0 file reads)
            if l.size != r.size {
                short_circuited_by_size.fetch_add(1, Ordering::Relaxed);
                return (
                    l_idx,
                    r_idx,
                    Some(format!("size-l-{}", l.size)),
                    Some(format!("size-r-{}", r.size)),
                );
            }

            // Stage 2b: Optional fast metadata mode (equal size + equal mtime -> identical)
            if fast_metadata_mode && l.last_modified != 0 && l.last_modified == r.last_modified {
                short_circuited_by_size.fetch_add(1, Ordering::Relaxed);
                let tag = format!("meta-{}-{}", l.size, l.last_modified);
                return (l_idx, r_idx, Some(tag.clone()), Some(tag));
            }

            // Stage 3: First-chunk + streaming BLAKE3
            match compare_equal_size_files(Path::new(&l.full_path), Path::new(&r.full_path), l.size) {
                Ok(PairComparison::Identical(hash)) => {
                    hashed_pairs.fetch_add(1, Ordering::Relaxed);
                    (l_idx, r_idx, Some(hash.clone()), Some(hash))
                }
                Ok(PairComparison::ChunkMismatch) => {
                    short_circuited_by_chunk.fetch_add(1, Ordering::Relaxed);
                    (
                        l_idx,
                        r_idx,
                        Some("chunk-diff-l".to_string()),
                        Some("chunk-diff-r".to_string()),
                    )
                }
                Ok(PairComparison::HashMismatch(lh, rh)) => {
                    hashed_pairs.fetch_add(1, Ordering::Relaxed);
                    (l_idx, r_idx, Some(lh), Some(rh))
                }
                Err(_) => (l_idx, r_idx, None, None),
            }
        })
        .collect();

    for (l_idx, r_idx, lh, rh) in pair_hashes {
        left_entries[l_idx].hash = lh;
        right_entries[r_idx].hash = rh;
    }

    Ok(NativeDirectoryCompareResult {
        left_entries,
        right_entries,
        elapsed_ms: started.elapsed().as_millis() as u64,
        stats: CompareStats {
            total_pairs,
            short_circuited_by_size: short_circuited_by_size.load(Ordering::Relaxed),
            short_circuited_by_chunk: short_circuited_by_chunk.load(Ordering::Relaxed),
            hashed_pairs: hashed_pairs.load(Ordering::Relaxed),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn short_circuits_different_sizes_and_first_chunk_and_full_stream() {
        let left_dir = tempdir().unwrap();
        let right_dir = tempdir().unwrap();

        // 1. Different size -> short-circuited by size
        fs::write(left_dir.path().join("diff_size.txt"), b"short").unwrap();
        fs::write(right_dir.path().join("diff_size.txt"), b"much longer text").unwrap();

        // 2. Same size (>8KB), differs at byte 0 -> short-circuited by first chunk
        let mut chunk_l = vec![b'A'; 16 * 1024];
        let mut chunk_r = vec![b'A'; 16 * 1024];
        chunk_r[0] = b'B';
        fs::write(left_dir.path().join("diff_head.bin"), &chunk_l).unwrap();
        fs::write(right_dir.path().join("diff_head.bin"), &chunk_r).unwrap();

        // 3. Same size (>8KB), differs only at the tail -> full BLAKE3 stream
        let tail_l = vec![b'X'; 20 * 1024];
        let mut tail_r = vec![b'X'; 20 * 1024];
        tail_r[19 * 1024] = b'Y';
        fs::write(left_dir.path().join("diff_tail.bin"), &tail_l).unwrap();
        fs::write(right_dir.path().join("diff_tail.bin"), &tail_r).unwrap();

        // 4. Identical file (>8KB)
        chunk_l[0] = b'Z';
        fs::write(left_dir.path().join("same.bin"), &chunk_l).unwrap();
        fs::write(right_dir.path().join("same.bin"), &chunk_l).unwrap();

        let result = compare_directories_impl(left_dir.path(), right_dir.path(), &[], false).unwrap();
        assert_eq!(result.stats.total_pairs, 4);
        assert_eq!(result.stats.short_circuited_by_size, 1);
        assert_eq!(result.stats.short_circuited_by_chunk, 1);
        assert_eq!(result.stats.hashed_pairs, 2);

        let left_map: HashMap<_, _> = result.left_entries.iter().map(|e| (e.path.as_str(), &e.hash)).collect();
        let right_map: HashMap<_, _> = result.right_entries.iter().map(|e| (e.path.as_str(), &e.hash)).collect();

        assert_ne!(left_map["diff_size.txt"], right_map["diff_size.txt"]);
        assert_ne!(left_map["diff_head.bin"], right_map["diff_head.bin"]);
        assert_ne!(left_map["diff_tail.bin"], right_map["diff_tail.bin"]);
        assert_eq!(left_map["same.bin"], right_map["same.bin"]);
    }
}
