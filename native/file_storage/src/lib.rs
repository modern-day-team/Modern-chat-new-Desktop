use mc_abi::{c_str, write_output};
use std::ffi::c_char;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const VERSION: &[u8] = b"0.2.0\0";
static STORAGE_DIR: Mutex<Option<PathBuf>> = Mutex::new(None);

fn safe_path(name: &str) -> Option<PathBuf> {
    let dir = STORAGE_DIR.lock().ok()?;
    let root = dir.as_ref()?;
    if name.is_empty() {
        return None;
    }
    let rel = Path::new(name);
    if !rel.is_relative() || rel.file_name().is_none() {
        return None;
    }
    let clean = PathBuf::from(name.replace('\\', "/"));
    let full = root.join(&clean);
    if !full.starts_with(root) {
        return None;
    }
    Some(full)
}

#[no_mangle]
pub extern "C" fn file_storage_version() -> *const c_char {
    VERSION.as_ptr() as *const c_char
}

#[no_mangle]
pub extern "C" fn file_storage_set_dir(dir: *const c_char) -> i32 {
    let dir = unsafe { c_str(dir) };
    if dir.is_empty() {
        return -1;
    }
    match STORAGE_DIR.lock() {
        Ok(mut guard) => {
            *guard = Some(PathBuf::from(dir));
            0
        }
        Err(_) => -1,
    }
}

/// 读取文件内容到调用方缓冲区；文件不存在时输出空串并返回 0。
#[no_mangle]
pub extern "C" fn file_storage_read(name: *const c_char, out: *mut c_char, cap: i32) -> i32 {
    let name = unsafe { c_str(name) };
    let path = match safe_path(&name) {
        Some(p) => p,
        None => return -1,
    };
    let text = match fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(_) => return -1,
    };
    unsafe { write_output(&text, out, cap) }
}

/// 写入文件；写入成功返回 0。
#[no_mangle]
pub extern "C" fn file_storage_write(name: *const c_char, content: *const c_char) -> i32 {
    let name = unsafe { c_str(name) };
    let content = unsafe { c_str(content) };
    let path = match safe_path(&name) {
        Some(p) => p,
        None => return -1,
    };
    if let Some(parent) = path.parent() {
        if fs::create_dir_all(parent).is_err() {
            return -1;
        }
    }
    match fs::write(path, content) {
        Ok(()) => 0,
        Err(_) => -1,
    }
}

/// 删除文件；不存在也视为成功。
#[no_mangle]
pub extern "C" fn file_storage_remove(name: *const c_char) -> i32 {
    let name = unsafe { c_str(name) };
    let path = match safe_path(&name) {
        Some(p) => p,
        None => return -1,
    };
    match fs::remove_file(path) {
        Ok(()) => 0,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
        Err(_) => -1,
    }
}
