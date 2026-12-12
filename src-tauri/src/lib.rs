use ignore::WalkBuilder;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeReadFileResult {
    pub path: String,
    pub name: String,
    pub bytes: Vec<u8>,
    pub size: u64,
    pub last_modified: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeWriteFileResult {
    pub success: bool,
    pub conflict: Option<bool>,
    pub new_last_modified: Option<u64>,
}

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

const DEFAULT_IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".wrangler",
    ".DS_Store",
    "Thumbs.db",
];

fn metadata_modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Computes a streaming BLAKE3 hash without loading the entire file into memory.
pub fn compute_file_blake3(path: &Path) -> Result<String, String> {
    let file = File::open(path).map_err(|e| format!("Failed to open {}: {}", path.display(), e))?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut hasher = blake3::Hasher::new();
    let mut buf = [0u8; 64 * 1024];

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

/// Scans a directory in parallel using `ignore` + `rayon` + streaming `blake3`.
pub fn scan_directory_impl(
    root_path: &Path,
    ignore_patterns: &[String],
    compute_hashes: bool,
) -> Result<Vec<NativeScannedEntry>, String> {
    if !root_path.exists() {
        return Err(format!("Directory does not exist: {}", root_path.display()));
    }

    let mut file_paths: Vec<(String, PathBuf)> = Vec::new();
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

        file_paths.push((rel, path.to_path_buf()));
    }

    let mut entries: Vec<NativeScannedEntry> = file_paths
        .into_par_iter()
        .filter_map(|(rel, full)| {
            let meta = fs::metadata(&full).ok()?;
            let name = full
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| rel.clone());
            let hash = if compute_hashes {
                compute_file_blake3(&full).ok()
            } else {
                None
            };

            Some(NativeScannedEntry {
                path: rel,
                name,
                full_path: full.to_string_lossy().to_string(),
                size: meta.len(),
                last_modified: metadata_modified_ms(&meta),
                hash,
            })
        })
        .collect();

    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

#[tauri::command]
fn pick_file() -> Option<String> {
    rfd::FileDialog::new()
        .pick_file()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn pick_directory() -> Option<String> {
    rfd::FileDialog::new()
        .pick_folder()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn save_file_dialog(suggested_name: String, content: String) -> Result<Option<String>, String> {
    let selected = rfd::FileDialog::new()
        .set_file_name(&suggested_name)
        .save_file();

    match selected {
        Some(path) => {
            fs::write(&path, content.as_bytes())
                .map_err(|e| format!("Failed to save file {}: {}", path.display(), e))?;
            Ok(Some(path.to_string_lossy().to_string()))
        }
        None => Ok(None),
    }
}

#[tauri::command]
fn read_file_bytes(path: String) -> Result<NativeReadFileResult, String> {
    let p = PathBuf::from(&path);
    let meta = fs::metadata(&p).map_err(|e| format!("Failed to stat {}: {}", path, e))?;
    let bytes = fs::read(&p).map_err(|e| format!("Failed to read {}: {}", path, e))?;
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());

    Ok(NativeReadFileResult {
        path,
        name,
        size: meta.len(),
        last_modified: metadata_modified_ms(&meta),
        bytes,
    })
}

#[tauri::command]
fn write_file_text(
    path: String,
    content: String,
    expected_last_modified: Option<u64>,
) -> Result<NativeWriteFileResult, String> {
    let p = PathBuf::from(&path);
    if let Some(expected_ms) = expected_last_modified {
        if let Ok(meta) = fs::metadata(&p) {
            let current_ms = metadata_modified_ms(&meta);
            if current_ms != 0 && current_ms != expected_ms {
                return Ok(NativeWriteFileResult {
                    success: false,
                    conflict: Some(true),
                    new_last_modified: None,
                });
            }
        }
    }

    fs::write(&p, content.as_bytes()).map_err(|e| format!("Failed to write {}: {}", path, e))?;
    let updated_meta = fs::metadata(&p).map_err(|e| format!("Failed to stat {}: {}", path, e))?;

    Ok(NativeWriteFileResult {
        success: true,
        conflict: None,
        new_last_modified: Some(metadata_modified_ms(&updated_meta)),
    })
}

#[tauri::command]
fn scan_directory(
    root_path: String,
    ignore_patterns: Vec<String>,
    compute_hashes: bool,
) -> Result<Vec<NativeScannedEntry>, String> {
    scan_directory_impl(Path::new(&root_path), &ignore_patterns, compute_hashes)
}

#[tauri::command]
fn get_cli_args() -> Vec<String> {
    std::env::args().skip(1).collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_file,
            pick_directory,
            save_file_dialog,
            read_file_bytes,
            write_file_text,
            scan_directory,
            get_cli_args,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MetaMerge Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn computes_consistent_blake3_hashes() {
        let dir = tempdir().unwrap();
        let file_a = dir.path().join("a.txt");
        let file_b = dir.path().join("b.txt");
        fs::write(&file_a, b"Hello, MetaMerge!").unwrap();
        fs::write(&file_b, b"Hello, MetaMerge!").unwrap();

        let hash_a = compute_file_blake3(&file_a).unwrap();
        let hash_b = compute_file_blake3(&file_b).unwrap();
        assert_eq!(hash_a, hash_b);
        assert_eq!(hash_a.len(), 64);
    }

    #[test]
    fn scans_directory_and_respects_ignore_patterns() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("node_modules/pkg")).unwrap();
        fs::write(dir.path().join("src/main.ts"), b"console.log('hi');").unwrap();
        fs::write(dir.path().join("node_modules/pkg/index.js"), b"ignored").unwrap();
        fs::write(dir.path().join("secret.log"), b"skip me").unwrap();

        let entries = scan_directory_impl(dir.path(), &["secret.log".to_string()], true).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].path, "src/main.ts");
        assert!(entries[0].hash.is_some());
    }

    #[test]
    fn writes_file_and_detects_external_modification_conflict() {
        let dir = tempdir().unwrap();
        let file_path = dir.path().join("note.txt");
        fs::write(&file_path, "v1").unwrap();

        let ok = write_file_text(
            file_path.to_string_lossy().to_string(),
            "v2".to_string(),
            None,
        )
        .unwrap();
        assert!(ok.success);
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "v2");

        let conflict = write_file_text(
            file_path.to_string_lossy().to_string(),
            "v3".to_string(),
            Some(1), // Stale timestamp
        )
        .unwrap();
        assert!(!conflict.success);
        assert_eq!(conflict.conflict, Some(true));
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "v2");
    }
}
