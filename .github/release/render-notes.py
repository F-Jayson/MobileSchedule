#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 .github/release/<tag>.json 渲染成 GitHub Release 正文。

用法：
    python3 .github/release/render-notes.py <notes.json> <tag> <versionCode> <signNote>

强制更新版本会在正文顶部插入「【强制更新】」标记，Android 端 AppUpdateChecker 据此把更新
对话框设为不可关闭；同时把「为什么必须更新」单列一节，方便用户在升级前判断影响。
"""
import json
import sys

INSTALL_SECTION = """### 安装包说明

#### Android 客户端
- **`arm64-v8a`**（推荐）：适用于绝大多数 64 位安卓手机
- **`universal`**：全架构通用安装包
- **`armeabi-v7a`** / **`x86_64`**：适用于旧款 32 位设备或模拟器

#### Windows 桌面端（x64）
- **`FJNU-Schedule-Setup-*-x64.exe`**（推荐）：Windows 安装向导版（支持自选安装路径、创建快捷方式与标准卸载）
- **`FJNU-Schedule-Portable-*-x64.exe`**：Windows 便携单文件版（免安装，双击即可运行）
- **`FJNU-Schedule-*-x64.zip`**：免安装绿色压缩包（解压后运行目录内的 `福建师范大学课程表.exe`）

#### 校验文件
- **`SHA256SUMS.txt`**：Android 与桌面端全部安装包的完整性校验文件
"""


def main() -> int:
    # 统一按 UTF-8 输出：Windows 本地预览时 stdout 默认是 cp936，会把中文写成乱码字节
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", newline="\n")

    if len(sys.argv) != 5:
        sys.stderr.write(__doc__)
        return 2

    notes_path, tag, version_code, sign_note = sys.argv[1:5]
    with open(notes_path, "r", encoding="utf-8") as handle:
        data = json.load(handle)

    out = []
    out.append("## 福建师范大学课程表 %s（versionCode: %s）" % (tag, version_code))
    out.append("")

    force = bool(data.get("forceUpdate"))
    summary = (data.get("summary") or "").strip()
    if force:
        out.append("> [!IMPORTANT]")
        out.append("> **【强制更新】本版本必须更新。** %s" % summary)
        out.append("")

    if sign_note.strip():
        out.append(sign_note.strip())
        out.append("")

    reasons = data.get("reasons") or []
    if reasons:
        out.append("### 为什么必须更新")
        out.append("")
        for index, reason in enumerate(reasons, start=1):
            out.append("%d. %s" % (index, reason))
        out.append("")

    sections = data.get("sections") or []
    if sections:
        out.append("### 更新内容")
        out.append("")
        for section in sections:
            title = (section.get("title") or "").strip()
            items = section.get("items") or []
            if not title or not items:
                continue
            out.append("#### %s" % title)
            out.append("")
            for item in items:
                out.append("- %s" % item)
            out.append("")

    steps = data.get("upgradeSteps") or []
    if steps:
        out.append("### 升级步骤")
        out.append("")
        for index, step in enumerate(steps, start=1):
            out.append("%d. %s" % (index, step))
        out.append("")

    out.append(INSTALL_SECTION.rstrip("\n"))
    out.append("")
    out.append("### 完整性校验")
    out.append("")
    out.append("```bash")
    out.append("sha256sum -c SHA256SUMS.txt")
    out.append("```")

    sys.stdout.write("\n".join(out).rstrip("\n") + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
