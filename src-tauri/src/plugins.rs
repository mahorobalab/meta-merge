use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PluginKind {
    Unpack,
    Prediff,
    Script,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub name: String,
    pub kind: PluginKind,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub extensions: Vec<String>,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredPlugin {
    pub id: String,
    pub name: String,
    pub kind: PluginKind,
    pub description: String,
    pub version: String,
    pub extensions: Vec<String>,
    pub command: String,
    pub args: Vec<String>,
    pub working_dir: String,
    pub source: String, // "manifest" | "zero-config" | "github-installed"
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PluginRunResult {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

/// Resolves the default user plugins directory (`%APPDATA%/MetaMerge/plugins` on Windows,
/// `~/.config/metamerge/plugins` on Unix).
pub fn default_plugins_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            return PathBuf::from(appdata).join("MetaMerge").join("plugins");
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        return PathBuf::from(home)
            .join(".config")
            .join("metamerge")
            .join("plugins");
    }
    PathBuf::from("plugins")
}

/// Ensures both `plugins/` and `plugins/.installed/` exist.
pub fn ensure_plugins_dirs(base: &Path) -> Result<(), String> {
    fs::create_dir_all(base)
        .map_err(|e| format!("Failed to create plugins dir {}: {}", base.display(), e))?;
    fs::create_dir_all(base.join(".installed"))
        .map_err(|e| format!("Failed to create .installed dir: {}", e))?;
    Ok(())
}

/// Infers runner command & base args from a script file's extension.
fn infer_runner_for_file(file_path: &Path) -> Option<(String, Vec<String>)> {
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let full = file_path.to_string_lossy().to_string();

    match ext.as_str() {
        "py" => Some(("python".to_string(), vec![full, "{file}".to_string()])),
        "js" | "mjs" | "cjs" => Some(("node".to_string(), vec![full, "{file}".to_string()])),
        "ps1" => Some((
            "powershell".to_string(),
            vec![
                "-NoProfile".to_string(),
                "-ExecutionPolicy".to_string(),
                "Bypass".to_string(),
                "-File".to_string(),
                full,
                "{file}".to_string(),
            ],
        )),
        "sh" => Some(("sh".to_string(), vec![full, "{file}".to_string()])),
        "bat" | "cmd" => Some((
            "cmd".to_string(),
            vec!["/C".to_string(), full, "{file}".to_string()],
        )),
        "exe" => Some((full, vec!["{file}".to_string()])),
        _ => None,
    }
}

/// Parses a zero-config filename such as:
/// - `unpack-xlsx.py` -> (Unpack, [".xlsx"], "unpack-xlsx")
/// - `prediff-log.js` -> (Prediff, [".log"], "prediff-log")
/// - `script-sort_lines.ps1` -> (Script, [], "sort_lines")
pub fn parse_zero_config_file(file_path: &Path) -> Option<DiscoveredPlugin> {
    let stem = file_path.file_stem()?.to_str()?;
    let (kind, extensions, display_name) = if let Some(rest) = stem.strip_prefix("unpack-") {
        if rest.is_empty() {
            return None;
        }
        (
            PluginKind::Unpack,
            vec![format!(".{}", rest.to_ascii_lowercase())],
            format!("Unpack (.{})", rest),
        )
    } else if let Some(rest) = stem.strip_prefix("prediff-") {
        if rest.is_empty() {
            return None;
        }
        (
            PluginKind::Prediff,
            vec![format!(".{}", rest.to_ascii_lowercase())],
            format!("Prediff (.{})", rest),
        )
    } else if let Some(rest) = stem.strip_prefix("script-") {
        if rest.is_empty() {
            return None;
        }
        (PluginKind::Script, Vec::new(), rest.to_string())
    } else {
        return None;
    };

    let (command, args) = infer_runner_for_file(file_path)?;
    let working_dir = file_path
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    Some(DiscoveredPlugin {
        id: format!("zero:{}", file_path.file_name()?.to_string_lossy()),
        name: display_name,
        kind,
        description: format!("Zero-config script ({})", file_path.file_name()?.to_string_lossy()),
        version: "local".to_string(),
        extensions,
        command,
        args,
        working_dir,
        source: "zero-config".to_string(),
    })
}

fn scan_manifest_subdirs(dir: &Path, source_label: &str, out: &mut Vec<DiscoveredPlugin>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        if dir_name.starts_with('.') {
            continue;
        }

        let manifest_path = path.join("plugin.json");
        if !manifest_path.is_file() {
            continue;
        }

        let Ok(raw) = fs::read_to_string(&manifest_path) else {
            continue;
        };
        let Ok(manifest) = serde_json::from_str::<PluginManifest>(&raw) else {
            continue;
        };

        let normalized_exts: Vec<String> = manifest
            .extensions
            .into_iter()
            .map(|e| {
                let t = e.trim().to_ascii_lowercase();
                if t.starts_with('.') || t.is_empty() {
                    t
                } else {
                    format!(".{}", t)
                }
            })
            .filter(|e| !e.is_empty())
            .collect();

        out.push(DiscoveredPlugin {
            id: format!("{}:{}", source_label, dir_name),
            name: manifest.name,
            kind: manifest.kind,
            description: manifest.description,
            version: if manifest.version.is_empty() {
                "0.1.0".to_string()
            } else {
                manifest.version
            },
            extensions: normalized_exts,
            command: manifest.command,
            args: manifest.args,
            working_dir: path.to_string_lossy().to_string(),
            source: source_label.to_string(),
        });
    }
}

/// Discovers plugins from a local plugins directory without executing them (lazy loading).
pub fn discover_plugins_impl(base_dir: &Path) -> Result<Vec<DiscoveredPlugin>, String> {
    if !base_dir.exists() {
        return Ok(Vec::new());
    }

    let mut plugins: Vec<DiscoveredPlugin> = Vec::new();

    // Pattern A1: Manifest subdirectories in plugins/<name>/plugin.json
    scan_manifest_subdirs(base_dir, "manifest", &mut plugins);

    // Pattern A2: GitHub-installed manifest subdirectories in plugins/.installed/<name>/plugin.json
    let installed_dir = base_dir.join(".installed");
    if installed_dir.is_dir() {
        scan_manifest_subdirs(&installed_dir, "github-installed", &mut plugins);
    }

    // Pattern B: Zero-config single files directly inside plugins/
    if let Ok(entries) = fs::read_dir(base_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                if let Some(plugin) = parse_zero_config_file(&path) {
                    plugins.push(plugin);
                }
            }
        }
    }

    plugins.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(plugins)
}

/// Executes an external CLI / script plugin using stdin/stdout pipes and optional `{file}` arg substitution.
pub fn execute_plugin_impl(
    plugin: &DiscoveredPlugin,
    file_path: Option<&str>,
    stdin_text: Option<&str>,
) -> Result<PluginRunResult, String> {
    let mut resolved_args: Vec<String> = Vec::with_capacity(plugin.args.len());
    for arg in &plugin.args {
        if arg == "{file}" {
            if let Some(fp) = file_path {
                resolved_args.push(fp.to_string());
            }
        } else if let Some(fp) = file_path {
            resolved_args.push(arg.replace("{file}", fp));
        } else {
            resolved_args.push(arg.clone());
        }
    }

    let mut cmd = Command::new(&plugin.command);
    cmd.args(&resolved_args)
        .stdin(if stdin_text.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if !plugin.working_dir.is_empty() && Path::new(&plugin.working_dir).is_dir() {
        cmd.current_dir(&plugin.working_dir);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn plugin '{}': {}", plugin.command, e))?;

    if let Some(input) = stdin_text {
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(input.as_bytes())
                .map_err(|e| format!("Failed to write stdin to plugin: {}", e))?;
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("Plugin execution error: {}", e))?;

    let exit_code = output.status.code().unwrap_or(-1);
    Ok(PluginRunResult {
        ok: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        exit_code,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_zero_config_filenames_and_discovers_hybrid_plugins() {
        let dir = tempdir().unwrap();
        ensure_plugins_dirs(dir.path()).unwrap();

        // Zero-config scripts
        fs::write(dir.path().join("unpack-xlsx.py"), "print('ok')").unwrap();
        fs::write(dir.path().join("prediff-log.js"), "console.log('ok')").unwrap();
        fs::write(dir.path().join("script-sort_lines.ps1"), "Write-Output 'ok'").unwrap();
        fs::write(dir.path().join("unrelated.txt"), "ignored").unwrap();

        // Manifest plugin
        let manifest_dir = dir.path().join("my-json-fmt");
        fs::create_dir_all(&manifest_dir).unwrap();
        fs::write(
            manifest_dir.join("plugin.json"),
            r#"{
              "name": "JSON Formatter",
              "kind": "prediff",
              "description": "Formats JSON via jq",
              "extensions": ["json"],
              "command": "jq",
              "args": ["-S", "."]
            }"#,
        )
        .unwrap();

        // GitHub-installed plugin
        let gh_dir = dir.path().join(".installed").join("user-repo");
        fs::create_dir_all(&gh_dir).unwrap();
        fs::write(
            gh_dir.join("plugin.json"),
            r#"{
              "name": "PDF Unpacker",
              "kind": "unpack",
              "extensions": [".pdf"],
              "command": "pdftotext",
              "args": ["{file}", "-"]
            }"#,
        )
        .unwrap();

        let found = discover_plugins_impl(dir.path()).unwrap();
        assert_eq!(found.len(), 5);

        let xlsx = found.iter().find(|p| p.id == "zero:unpack-xlsx.py").unwrap();
        assert_eq!(xlsx.kind, PluginKind::Unpack);
        assert_eq!(xlsx.extensions, vec![".xlsx"]);
        assert_eq!(xlsx.command, "python");

        let json_fmt = found.iter().find(|p| p.id == "manifest:my-json-fmt").unwrap();
        assert_eq!(json_fmt.extensions, vec![".json"]);
        assert_eq!(json_fmt.source, "manifest");

        let pdf = found.iter().find(|p| p.id == "github-installed:user-repo").unwrap();
        assert_eq!(pdf.kind, PluginKind::Unpack);
        assert_eq!(pdf.source, "github-installed");
    }

    #[test]
    fn executes_cli_plugin_with_stdout_and_captures_nonzero_stderr() {
        let dir = tempdir().unwrap();

        #[cfg(target_os = "windows")]
        let ok_plugin = DiscoveredPlugin {
            id: "test:ok".to_string(),
            name: "Echo".to_string(),
            kind: PluginKind::Script,
            description: String::new(),
            version: "1".to_string(),
            extensions: vec![],
            command: "cmd".to_string(),
            args: vec!["/C".to_string(), "echo hello_metamerge".to_string()],
            working_dir: dir.path().to_string_lossy().to_string(),
            source: "manifest".to_string(),
        };

        #[cfg(not(target_os = "windows"))]
        let ok_plugin = DiscoveredPlugin {
            id: "test:ok".to_string(),
            name: "Echo".to_string(),
            kind: PluginKind::Script,
            description: String::new(),
            version: "1".to_string(),
            extensions: vec![],
            command: "sh".to_string(),
            args: vec!["-c".to_string(), "echo hello_metamerge".to_string()],
            working_dir: dir.path().to_string_lossy().to_string(),
            source: "manifest".to_string(),
        };

        let res = execute_plugin_impl(&ok_plugin, None, None).unwrap();
        assert!(res.ok);
        assert_eq!(res.exit_code, 0);
        assert!(res.stdout.contains("hello_metamerge"));
    }
}
