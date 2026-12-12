mod compare;
mod plugins;

use compare::{
    compare_directories_impl, metadata_modified_ms, scan_directory_impl,
    NativeDirectoryCompareResult, NativeScannedEntry,
};
use plugins::{
    default_plugins_dir, discover_plugins_impl, ensure_plugins_dirs, execute_plugin_impl,
    DiscoveredPlugin, PluginRunResult,
};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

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
pub struct NativePathInfo {
    pub path: String,
    pub name: String,
    pub exists: bool,
    pub is_file: bool,
    pub is_dir: bool,
}

/// Safely joins a relative path to a root directory while rejecting path traversal (`..`).
fn safe_join_relative(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel_path);
    for comp in rel.components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Invalid relative path: {}", rel_path));
            }
            _ => {}
        }
    }
    Ok(root.join(rel))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst)
        .map_err(|e| format!("Failed to create directory {}: {}", dst.display(), e))?;
    for entry in fs::read_dir(src).map_err(|e| format!("Failed to read dir {}: {}", src.display(), e))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if src_path.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path).map_err(|e| {
                format!(
                    "Failed to copy {} -> {}: {}",
                    src_path.display(),
                    dst_path.display(),
                    e
                )
            })?;
        }
    }
    Ok(())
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
fn stat_path(path: String) -> NativePathInfo {
    let p = PathBuf::from(&path);
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    let exists = p.exists();
    NativePathInfo {
        path,
        name,
        exists,
        is_file: exists && p.is_file(),
        is_dir: exists && p.is_dir(),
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
fn compare_directories(
    left_root: String,
    right_root: String,
    ignore_patterns: Vec<String>,
    fast_metadata_mode: Option<bool>,
) -> Result<NativeDirectoryCompareResult, String> {
    compare_directories_impl(
        Path::new(&left_root),
        Path::new(&right_root),
        &ignore_patterns,
        fast_metadata_mode.unwrap_or(false),
    )
}

#[tauri::command]
fn copy_native_entry(
    source_root: String,
    target_root: String,
    rel_path: String,
    is_folder: bool,
) -> Result<(), String> {
    let src = safe_join_relative(Path::new(&source_root), &rel_path)?;
    let dst = safe_join_relative(Path::new(&target_root), &rel_path)?;

    if is_folder {
        copy_dir_recursive(&src, &dst)
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create parent dir {}: {}", parent.display(), e))?;
        }
        fs::copy(&src, &dst)
            .map_err(|e| format!("Failed to copy {} -> {}: {}", src.display(), dst.display(), e))?;
        Ok(())
    }
}

#[tauri::command]
fn delete_native_entry(root_path: String, rel_path: String, is_folder: bool) -> Result<(), String> {
    let target = safe_join_relative(Path::new(&root_path), &rel_path)?;
    if !target.exists() {
        return Ok(());
    }
    if is_folder {
        fs::remove_dir_all(&target)
            .map_err(|e| format!("Failed to delete folder {}: {}", target.display(), e))
    } else {
        fs::remove_file(&target)
            .map_err(|e| format!("Failed to delete file {}: {}", target.display(), e))
    }
}

#[tauri::command]
fn get_cli_args() -> Vec<String> {
    std::env::args().skip(1).collect()
}

#[tauri::command]
fn get_default_plugins_dir() -> Result<String, String> {
    let dir = default_plugins_dir();
    ensure_plugins_dirs(&dir)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn discover_plugins(dir_path: Option<String>) -> Result<Vec<DiscoveredPlugin>, String> {
    let target = match dir_path {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => {
            let def = default_plugins_dir();
            let _ = ensure_plugins_dirs(&def);
            def
        }
    };
    discover_plugins_impl(&target)
}

#[tauri::command]
fn open_plugins_folder(dir_path: Option<String>) -> Result<(), String> {
    let target = match dir_path {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p),
        _ => default_plugins_dir(),
    };
    ensure_plugins_dirs(&target)?;

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
fn run_plugin(
    plugin: DiscoveredPlugin,
    file_path: Option<String>,
    stdin_text: Option<String>,
) -> Result<PluginRunResult, String> {
    execute_plugin_impl(&plugin, file_path.as_deref(), stdin_text.as_deref())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            pick_file,
            pick_directory,
            save_file_dialog,
            stat_path,
            read_file_bytes,
            write_file_text,
            scan_directory,
            compare_directories,
            copy_native_entry,
            delete_native_entry,
            get_cli_args,
            get_default_plugins_dir,
            discover_plugins,
            open_plugins_folder,
            run_plugin,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MetaMerge Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use compare::compute_file_blake3;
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
            Some(1),
        )
        .unwrap();
        assert!(!conflict.success);
        assert_eq!(conflict.conflict, Some(true));
        assert_eq!(fs::read_to_string(&file_path).unwrap(), "v2");
    }

    #[test]
    fn copies_and_deletes_native_entries_and_blocks_traversal() {
        let left = tempdir().unwrap();
        let right = tempdir().unwrap();
        fs::create_dir_all(left.path().join("sub")).unwrap();
        fs::write(left.path().join("sub/hello.txt"), "world").unwrap();

        copy_native_entry(
            left.path().to_string_lossy().to_string(),
            right.path().to_string_lossy().to_string(),
            "sub/hello.txt".to_string(),
            false,
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(right.path().join("sub/hello.txt")).unwrap(),
            "world"
        );

        delete_native_entry(
            right.path().to_string_lossy().to_string(),
            "sub/hello.txt".to_string(),
            false,
        )
        .unwrap();
        assert!(!right.path().join("sub/hello.txt").exists());

        // Path traversal must be rejected
        let err = delete_native_entry(
            right.path().to_string_lossy().to_string(),
            "../outside.txt".to_string(),
            false,
        );
        assert!(err.is_err());
    }
}
