use mc_abi::{c_str, write_output};
use mcpg::Manifest;
use std::collections::HashMap;
use std::ffi::{c_char, CString};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const VERSION: &[u8] = b"0.0.1\0";
static LOADED_LIBS: Mutex<Option<HashMap<String, libloading::Library>>> = Mutex::new(None);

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

#[no_mangle]
pub extern "C" fn plugins_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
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

/// 从插件 DLL 获取渲染变量（由 DLL 赋值，宿主不直接把核心数据交给插件）。
#[no_mangle]
pub extern "C" fn plugins_render_vars(
    id: *const c_char,
    requested_json: *const c_char,
    out: *mut c_char,
    cap: i32,
) -> i32 {
    let id = unsafe { c_str(id) };
    let requested = unsafe { c_str(requested_json) };
    type VarsFn = unsafe extern "C" fn(*const c_char, *mut c_char, i32) -> i32;
    let guard = match LOADED_LIBS.lock() {
        Ok(g) => g,
        Err(_) => return write_output("{}", out, cap),
    };
    let lib = match guard.as_ref().and_then(|m| m.get(&id)) {
        Some(l) => l,
        None => return write_output("{}", out, cap),
    };
    unsafe {
        let vars: libloading::Symbol<VarsFn> = match lib.get(b"mc_plugin_render_vars\0") {
            Ok(f) => f,
            Err(_) => return write_output("{}", out, cap),
        };
        let req = CString::new(requested).unwrap_or_else(|_| CString::new("[]").unwrap());
        let mut buf = Buffer::new();
        let code = vars(req.as_ptr(), buf.ptr(), buf.cap());
        if code < 0 {
            return write_output("{}", out, cap);
        }
        write_output(&buf.text(), out, cap)
    }
}

/// 列出已安装插件的 manifest JSON 数组。
#[no_mangle]
pub extern "C" fn plugins_list(plugins_dir: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let root = PathBuf::from(unsafe { c_str(plugins_dir) });
    let list = manifests_in(&root);
    let json = serde_json::to_string(&list).unwrap_or_else(|_| "[]".to_string());
    write_output(&json, out, cap)
}

/// 删除插件目录。
#[no_mangle]
pub extern "C" fn plugins_remove(plugins_dir: *const c_char, id: *const c_char) -> i32 {
    let root = PathBuf::from(unsafe { c_str(plugins_dir) });
    let id = unsafe { c_str(id) };
    let target = match safe_dir(&root, &id) {
        Some(d) => d,
        None => return -1,
    };
    match fs::remove_dir_all(&target) {
        Ok(()) => 0,
        Err(_) => -1,
    }
}

struct Buffer {
    buf: Vec<u8>,
}

impl Buffer {
    fn new() -> Self {
        Self { buf: vec![0u8; 64 * 1024] }
    }
    fn ptr(&mut self) -> *mut c_char {
        self.buf.as_mut_ptr() as *mut c_char
    }
    fn cap(&self) -> i32 {
        self.buf.len() as i32
    }
    fn text(&self) -> String {
        let len = self.buf.iter().position(|&b| b == 0).unwrap_or(self.buf.len());
        String::from_utf8_lossy(&self.buf[..len]).to_string()
    }
}

/// 加载 Rust 侧插件 DLL 并调用 mc_plugin_init 返回初始化信息。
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

    type InitFn = unsafe extern "C" fn(*mut c_char, i32) -> i32;
    unsafe {
        let lib = match libloading::Library::new(&dll_path) {
            Ok(l) => l,
            Err(e) => return write_output(&format!("加载插件 DLL 失败：{}", e), out, cap),
        };
        let init: libloading::Symbol<InitFn> = match lib.get(b"mc_plugin_init\0") {
            Ok(f) => f,
            Err(e) => return write_output(&format!("缺少 mc_plugin_init：{}", e), out, cap),
        };
        let mut buf = Buffer::new();
        let code = init(buf.ptr(), buf.cap());
        let result = if code < 0 {
            buf.text()
        } else {
            format!("{{\"ok\":true,\"info\":{}}}", buf.text())
        };
        if let Ok(mut guard) = LOADED_LIBS.lock() {
            guard.get_or_insert_with(HashMap::new).insert(id.clone(), lib);
        }
        write_output(&result, out, cap)
    }
}

/// 调用已加载插件 DLL 的 mc_plugin_invoke(method, args_json, out, cap)。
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
    type InvokeFn = unsafe extern "C" fn(*const c_char, *const c_char, *mut c_char, i32) -> i32;
    let guard = match LOADED_LIBS.lock() {
        Ok(g) => g,
        Err(_) => return write_output("DLL 表不可用", out, cap),
    };
    let lib = match guard.as_ref().and_then(|m| m.get(&id)) {
        Some(l) => l,
        None => return write_output("插件 DLL 尚未加载", out, cap),
    };
    unsafe {
        let invoke: libloading::Symbol<InvokeFn> = match lib.get(b"mc_plugin_invoke\0") {
            Ok(f) => f,
            Err(e) => return write_output(&format!("缺少 mc_plugin_invoke：{}", e), out, cap),
        };
        let m = CString::new(method).unwrap_or_else(|_| CString::new("").unwrap());
        let a = CString::new(args).unwrap_or_else(|_| CString::new("").unwrap());
        invoke(m.as_ptr(), a.as_ptr(), out, cap)
    }
}
