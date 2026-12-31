use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(dir: &Path, base: &Path, out: &mut BTreeMap<String, Vec<u8>>) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        let name = path
            .strip_prefix(base)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .replace('\\', "/");
        if name == "manifest.json" {
            continue;
        }
        if path.is_dir() {
            collect_files(&path, base, out)?;
        } else {
            out.insert(name, fs::read(&path).map_err(|e| e.to_string())?);
        }
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 4 || args[1] != "pack" {
        eprintln!("用法: mcpg-pack pack <插件目录> -o <输出.modernchatplugin|.modcp>");
        std::process::exit(1);
    }
    let dir = PathBuf::from(&args[2]);
    let output = if args.len() >= 6 && args[4] == "-o" {
        PathBuf::from(&args[5])
    } else {
        dir.with_extension("modernchatplugin")
    };

    let manifest_text = fs::read_to_string(dir.join("manifest.json"))
        .unwrap_or_else(|e| panic!("读取 manifest.json 失败：{}", e));
    let manifest: mcpg::Manifest = serde_json::from_str(&manifest_text)
        .unwrap_or_else(|e| panic!("解析 manifest.json 失败：{}", e));

    let mut files = BTreeMap::new();
    collect_files(&dir, &dir, &mut files).unwrap_or_else(|e| panic!("收集插件文件失败：{}", e));

    let bytes = mcpg::pack(&manifest, &files).unwrap_or_else(|e| panic!("打包失败：{}", e));
    fs::write(&output, &bytes).unwrap_or_else(|e| panic!("写入 {} 失败：{}", output.display(), e));
    println!("已生成 {}（{} 字节，插件 {} v{}）", output.display(), bytes.len(), manifest.id, manifest.version);
}
