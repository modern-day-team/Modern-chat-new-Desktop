use mc_abi::{c_str, write_output};
use mcpg::Manifest;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::c_char;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::Mutex;

const VERSION: &[u8] = b"0.0.1\0";

/// 插件不再在宿主进程内加载：每个插件运行在独立的 plugin-host 进程，通过 stdio JSON-RPC 通信。
struct RpcClient {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    seq: u64,
}

static LOADED: Mutex<Option<HashMap<String, RpcClient>>> = Mutex::new(None);
static HOST_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);

/// 与 web 端对齐的敏感权限：涉及聊天正文、会话、服务器/账号数据、网络与存储。
/// 声明这些权限的插件必须经过用户显式弹窗授权，未授权一律拒绝。
const SENSITIVE_PERMISSIONS: &[&str] = &[
    "conv:read",
    "conv:write",
    "message:read",
    "message:send",
    "message:render",
    "data",
    "net",
    "file:upload",
    "ai",
    "storage",
];

fn safe_dir(root: &Path, id: &str) -> Option<PathBuf> {
    if id.is_empty() || id.contains('/') || id.contains('\\') || id.contains("..") {
        return None;
    }
    let dir = root.join(id);
    if !dir.starts_with(root) {
        return None;
    }
    Some(dir)
}

fn manifests_in(root: &Path) -> Vec<Manifest> {
    let mut out = Vec::new();
    let entries = match fs::read_dir(root) {
        Ok(e) => e,
        Err(_) => return out,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if let Ok(text) = fs::read_to_string(path.join("manifest.json")) {
            if let Ok(manifest) = serde_json::from_str::<Manifest>(&text) {
                out.push(manifest);
            }
        }
    }
    out
}

fn host_exe() -> Option<PathBuf> {
    if let Ok(guard) = HOST_PATH.lock() {
        if let Some(p) = guard.as_ref() {
            if p.exists() {
                return Some(p.clone());
            }
        }
    }
    if let Ok(p) = std::env::var("MC_PLUGIN_HOST") {
        let path = PathBuf::from(p);
        if path.exists() {
            return Some(path);
        }
    }
    None
}

fn spawn_host(dll_path: &Path) -> Result<RpcClient, String> {
    let exe = host_exe().ok_or_else(|| "plugin-host 运行时未找到（请检查安装资源）".to_string())?;
    let mut cmd = Command::new(exe);
    cmd.arg(dll_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        // 不弹出控制台黑框
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("启动插件进程失败：{}", e))?;
    let stdin = child.stdin.take().ok_or_else(|| "插件进程 stdin 不可用".to_string())?;
    let stdout = child.stdout.take().ok_or_else(|| "插件进程 stdout 不可用".to_string())?;
    Ok(RpcClient { child, stdin, stdout: BufReader::new(stdout), seq: 0 })
}

fn rpc_call(client: &mut RpcClient, method: &str, params: Value) -> Result<String, String> {
    client.seq += 1;
    let id = client.seq;
    let req = json!({ "id": id, "method": method, "params": params });
    writeln!(client.stdin, "{}", req)
        .and_then(|_| client.stdin.flush())
        .map_err(|e| format!("RPC 发送失败：{}", e))?;

    let mut line = String::new();
    client.stdout.read_line(&mut line).map_err(|e| format!("RPC 读取失败：{}", e))?;
    if line.is_empty() {
        return Err("插件进程已退出（可能崩溃）".into());
    }
    let resp: Value = serde_json::from_str(line.trim()).map_err(|e| format!("RPC 响应无效：{}", e))?;
    if resp.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(resp.get("result").and_then(Value::as_str).unwrap_or("").to_string())
    } else {
        Err(resp.get("error").and_then(Value::as_str).unwrap_or("插件调用失败").to_string())
    }
}

fn terminate(client: &mut RpcClient) {
    let _ = rpc_call(client, "shutdown", json!({}));
    let _ = client.child.kill();
    let _ = client.child.wait();
}

fn unload_internal(id: &str) {
    if let Ok(mut guard) = LOADED.lock() {
        if let Some(map) = guard.as_mut() {
            if let Some(mut client) = map.remove(id) {
                terminate(&mut client);
            }
        }
    }
}

#[no_mangle]
pub extern "C" fn plugins_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
}

/// 由宿主传入 plugin-host 可执行文件绝对路径。
#[no_mangle]
pub extern "C" fn plugins_set_host_path(path: *const c_char) -> i32 {
    let text = unsafe { c_str(path) };
    if text.is_empty() {
        return -1;
    }
    let p = PathBuf::from(text);
    if !p.exists() {
        return -1;
    }
    if let Ok(mut guard) = HOST_PATH.lock() {
        *guard = Some(p);
        0
    } else {
        -1
    }
}

/// 输出敏感权限名 JSON 数组。
#[no_mangle]
pub extern "C" fn plugins_sensitive_permissions(out: *mut c_char, cap: i32) -> i32 {
    let json = serde_json::to_string(&SENSITIVE_PERMISSIONS).unwrap_or_else(|_| "[]".into());
    write_output(&json, out, cap)
}

/// 检查权限列表中的敏感权限，返回其 JSON 数组。
#[no_mangle]
pub extern "C" fn plugins_check_sensitive(
    permissions_json: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let text = unsafe { c_str(permissions_json) };
    let perms: Vec<String> = serde_json::from_str(&text).unwrap_or_default();
    let hits: Vec<&str> = perms
        .iter()
        .filter(|p| SENSITIVE_PERMISSIONS.contains(&p.as_str()))
        .map(|p| p.as_str())
        .collect();
    let json = serde_json::to_string(&hits).unwrap_or_else(|_| "[]".into());
    write_output(&json, out, cap)
}

/// 仅检查 .modernchatplugin / .modcp 包并返回 manifest JSON，不落盘（用于导入前弹窗授权预览）。
#[no_mangle]
pub extern "C" fn plugins_inspect(src_path: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let src = PathBuf::from(unsafe { c_str(src_path) });
    let data = match fs::read(&src) {
        Ok(d) => d,
        Err(e) => return write_output(&format!("读取插件包失败：{}", e), out, cap),
    };
    match mcpg::unpack(&data) {
        Ok((manifest, _)) => match serde_json::to_string(&manifest) {
            Ok(json) => write_output(&json, out, cap),
            Err(_) => write_output("序列化 manifest 失败", out, cap),
        },
        Err(e) => write_output(&format!("校验失败：{}", e), out, cap),
    }
}

/// 导入 .modernchatplugin / .modcp 插件包：校验并解包，写入 userData/plugins/<id>/，返回 manifest JSON。
#[no_mangle]
pub extern "C" fn plugins_import(
    src_path: *const c_char,
    plugins_dir: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let src = PathBuf::from(unsafe { c_str(src_path) });
    let root = PathBuf::from(unsafe { c_str(plugins_dir) });
    let data = match fs::read(&src) {
        Ok(d) => d,
        Err(e) => return write_output(&format!("读取插件包失败：{}", e), out, cap),
    };
    let (manifest, files) = match mcpg::unpack(&data) {
        Ok(r) => r,
        Err(e) => return write_output(&format!("导入失败：{}", e), out, cap),
    };
    let target = match safe_dir(&root, &manifest.id) {
        Some(d) => d,
        None => return write_output("插件 ID 非法", out, cap),
    };
    if fs::create_dir_all(&target).is_err() {
        return write_output("创建插件目录失败", out, cap);
    }
    for (name, bytes) in &files {
        let clean = name.replace('\\', "/");
        let rel = Path::new(&clean);
        if rel.is_absolute() || rel.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
            continue;
        }
        let dest = target.join(rel);
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::write(&dest, bytes).is_err() {
            return write_output(&format!("写入插件文件失败：{}", name), out, cap);
        }
    }
    let manifest_json = match serde_json::to_string(&manifest) {
        Ok(s) => s,
        Err(_) => return write_output("序列化 manifest 失败", out, cap),
    };
    let _ = fs::write(target.join("manifest.json"), &manifest_json);
    write_output(&manifest_json, out, cap)
}

/// 列出已安装插件的 manifest JSON 数组。
#[no_mangle]
pub extern "C" fn plugins_list(plugins_dir: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let root = PathBuf::from(unsafe { c_str(plugins_dir) });
    let list = manifests_in(&root);
    let json = serde_json::to_string(&list).unwrap_or_else(|_| "[]".to_string());
    write_output(&json, out, cap)
}

/// 删除插件目录（先终止其 RPC 子进程，避免 DLL 被占用）。
#[no_mangle]
pub extern "C" fn plugins_remove(plugins_dir: *const c_char, id: *const c_char) -> i32 {
    let root = PathBuf::from(unsafe { c_str(plugins_dir) });
    let id = unsafe { c_str(id) };
    let target = match safe_dir(&root, &id) {
        Some(d) => d,
        None => return -1,
    };
    unload_internal(&id);
    match fs::remove_dir_all(&target) {
        Ok(()) => 0,
        Err(_) => -1,
    }
}

/// 启动独立插件进程并调用 mc_plugin_init，返回初始化信息。
#[no_mangle]
pub extern "C" fn plugins_native_load(
    plugins_dir: *const c_char,
    id: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let root = PathBuf::from(unsafe { c_str(plugins_dir) });
    let id = unsafe { c_str(id) };
    let target = match safe_dir(&root, &id) {
        Some(d) => d,
        None => return write_output("插件 ID 非法", out, cap),
    };
    let manifest: Manifest = match fs::read_to_string(target.join("manifest.json"))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
    {
        Some(m) => m,
        None => return write_output("插件 manifest 不存在", out, cap),
    };
    let rel = match manifest.entry.native {
        Some(r) => r,
        None => return write_output("该插件无 Rust 侧 DLL", out, cap),
    };
    let dll_path = target.join(&rel);
    if !dll_path.exists() {
        return write_output("插件 DLL 不存在", out, cap);
    }

    unload_internal(&id);
    let mut client = match spawn_host(&dll_path) {
        Ok(c) => c,
        Err(e) => return write_output(&e, out, cap),
    };
    match rpc_call(&mut client, "init", json!({})) {
        Ok(result) => {
            let output = format!("{{\"ok\":true,\"info\":{}}}", result);
            if let Ok(mut guard) = LOADED.lock() {
                guard.get_or_insert_with(HashMap::new).insert(id.clone(), client);
            }
            write_output(&output, out, cap)
        }
        Err(e) => {
            terminate(&mut client);
            write_output(&e, out, cap)
        }
    }
}

/// 通过 RPC 调用插件进程的 mc_plugin_invoke(method, args_json)。
#[no_mangle]
pub extern "C" fn plugins_native_call(
    id: *const c_char,
    method: *const c_char,
    args_json: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let id = unsafe { c_str(id) };
    let method = unsafe { c_str(method) };
    let args = unsafe { c_str(args_json) };
    let mut guard = match LOADED.lock() {
        Ok(g) => g,
        Err(_) => return write_output("插件进程表不可用", out, cap),
    };
    let client = match guard.as_mut().and_then(|m| m.get_mut(&id)) {
        Some(c) => c,
        None => return write_output("插件进程尚未加载", out, cap),
    };
    match rpc_call(client, "invoke", json!({ "method": method, "args": args })) {
        Ok(result) => write_output(&result, out, cap),
        Err(e) => write_output(&e, out, cap),
    }
}

/// 通过 RPC 从插件进程获取渲染变量（由 DLL 赋值）。
#[no_mangle]
pub extern "C" fn plugins_render_vars(
    id: *const c_char,
    requested_json: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let id = unsafe { c_str(id) };
    let requested = unsafe { c_str(requested_json) };
    let mut guard = match LOADED.lock() {
        Ok(g) => g,
        Err(_) => return write_output("{}", out, cap),
    };
    let client = match guard.as_mut().and_then(|m| m.get_mut(&id)) {
        Some(c) => c,
        None => return write_output("{}", out, cap),
    };
    match rpc_call(client, "render_vars", json!({ "requested": requested })) {
        Ok(result) => write_output(&result, out, cap),
        Err(_) => write_output("{}", out, cap),
    }
}

/// 终止指定插件的 RPC 进程。
#[no_mangle]
pub extern "C" fn plugins_native_unload(id: *const c_char) -> i32 {
    let id = unsafe { c_str(id) };
    unload_internal(&id);
    0
}
