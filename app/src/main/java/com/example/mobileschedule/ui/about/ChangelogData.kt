package com.example.mobileschedule.ui.about

import com.example.mobileschedule.BuildConfig
import com.example.mobileschedule.data.model.AppUpdateInfo
import com.example.mobileschedule.data.model.VersionComparator

/**
 * Represents a single version release changelog item.
 */
data class ChangelogEntry(
    val versionName: String,
    val releaseDate: String,
    val releaseTitle: String,
    val highlights: List<String>,
    val fullNotes: String,
    val isRemoteNew: Boolean = false,
    val remoteUpdateInfo: AppUpdateInfo? = null,
)

/**
 * Repository providing bundled historical changelog entries and merging them with remote updates.
 */
object ChangelogRepository {

    /**
     * Parse raw release notes (markdown or bullet list) into clean highlight bullet strings.
     */
    fun parseHighlights(rawNotes: String): List<String> {
        if (rawNotes.isBlank()) return emptyList()
        val result = mutableListOf<String>()
        var inCodeBlock = false
        for (rawLine in rawNotes.lines()) {
            val line = rawLine.trim()
            if (line.startsWith("```")) {
                inCodeBlock = !inCodeBlock
                continue
            }
            if (inCodeBlock || line.isBlank()) continue
            if (line.startsWith("#") || line.startsWith(">") || line.startsWith("---")) continue

            val cleaned = line.removePrefix("• ")
                .removePrefix("- ")
                .removePrefix("* ")
                .replace(Regex("""^\d+\.\s*"""), "")
                .trim()
            if (cleaned.isNotBlank()) {
                result.add(cleaned)
            }
        }
        return result
    }

    /**
     * Bundled immutable historical changelog up to the current release.
     */
    val bundledChangelogs: List<ChangelogEntry> = listOf(
        ChangelogEntry(
            versionName = "1.9.4",
            releaseDate = "2026-12-15",
            releaseTitle = "修复桌面端统一账号登录换票与回调窗口拦截问题",
            highlights = listOf(
                "修复桌面端首次统一账号登录时 PKCE 换票接口路径偏差导致的换票失败问题",
                "重构桌面端隔离登录窗口为非持久化独立会话，并接入协议层与回调页 DOM 双重拦截，彻底解决登录后停留成功页不关闭问题",
                "同步双端版本号至 1.9.4 并补充登录窗口自动化回归测试",
            ),
            fullNotes = """
                • 桌面端统一账号登录修复：将 PKCE 换票请求路径与服务端 `/api/auth/mobile/exchange` 对齐，解决首次认证后提示换票失败的问题。
                • 登录窗口会话隔离与回调捕获升级：每次登录启用独立非持久化内存分区，并通过 Electron 协议层拦截 `mobileschedule://auth/callback` 及回调页 DOM 兜底读取，解决再次登录停留在登录成功页不跳转关闭的问题。
                • 工程与回归保障：新增桌面端登录窗口单元测试，保持 Android 端与桌面端版本号同步至 1.9.4。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.9.3",
            releaseDate = "2026-12-15",
            releaseTitle = "桌面端接入完整云账号登录、三端课表同步与账号中心",
            highlights = listOf(
                "桌面端统一账号登录：新增隔离窗口 Keycloak OIDC PKCE 登录与开发测试登录，采用 Windows DPAPI 安全存储会话令牌并保留离线优先体验",
                "三端课表同步：支持手机、网页与桌面端智能/拉取/推送同步，内置内容哈希比对与双向冲突二选一确认，防止本地课表误覆盖",
                "桌面账号中心与社交分享：支持生成与作废课表分享码（SC-XXXX）、隐私空闲比对密钥、云端历史快照、ICS 日历订阅及多设备会话管理",
                "校园数据云同步：桌面端支持一键同步云端空教室快照，并在未导入本地全校档案时自动回退查询云端全校/教室/前瞻课表",
            ),
            fullNotes = """
                ### 桌面端云账号与三端课表同步
                - 桌面端保留离线优先、无登录门禁体验，新增可选统一账号登录（主线/备用线路与 DPAPI 加密持久化）。
                - 支持与手机端、网页端进行双向/单向课表快照同步，内置双向改动冲突拦截与手动解决入口。

                ### 桌面账号中心与校园云同步
                - 新增课表分享码快捷导入与生成、隐私密钥好友空闲比对、云端历史快照恢复、ICS 日历订阅及设备会话下线管理。
                - 支持云端空教室快照一键拉取与全校/教室/前瞻课表云端公开接口自动兜底；管理员账号可在桌面端直接管理校园共享数据。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.9.2",
            releaseDate = "2026-12-15",
            releaseTitle = "桌面端安装向导/便携双形态发布、双端联合发版与桌面更新检查",
            highlights = listOf(
                "Windows 桌面端打包升级：支持一次性生成 NSIS 安装向导版、Portable 便携单文件版与 Zip 免安装压缩包，自动在无 '@' 临时目录暂存以规避特殊路径构建异常",
                "双端联合发布流水线：GitHub Actions 在 v* 发版时并行构建 Android 四架构 APK 与 Windows 桌面端三形态产物，完成桌面端冒烟测试后统一汇总至同一 Release",
                "桌面端检查更新：设置中心新增版本检查卡片，支持识别强制更新标记并切换 GitHub 直连或加速镜像下载对应安装包",
                "版本体系对齐：桌面端与 Android 端默认版本统一对齐至 1.9.2（Android versionCode 10902）",
            ),
            fullNotes = """
                ### 桌面端双形态打包与工程增强
                - `electron-builder` 默认同时产出 `FJNU-Schedule-Setup-<version>-x64.exe`（安装向导版）、`FJNU-Schedule-Portable-<version>-x64.exe`（便携单文件版）与 `FJNU-Schedule-<version>-x64.zip`（免安装压缩包）。
                - 打包脚本支持版本与输出目录覆写，在工作区含 `@` 字符时自动切换至系统临时目录无 `@` 暂存区打包并容错同步产物。

                ### 桌面端检查更新与双端联合发布
                - 桌面端「设置中心」新增版本检查与下载镜像切换（GitHub 直连、`gh-proxy.com`、`ghproxy.net`），支持一键直达安装向导版、便携版或压缩包下载。
                - GitHub Actions 联合发布流水线新增 Windows 构建与 `--smoke-test` 校验任务，与 Android 产物共同生成统一 `SHA256SUMS.txt` 并发布至同一 GitHub Release。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.9.1",
            releaseDate = "2026-12-15",
            releaseTitle = "修复全校课表筛选/搜索闪退与全仓安全、并发稳定性加固",
            highlights = listOf(
                "修复全校课表闪退：解决服务端历史档案中同班级重复键导致的列表闪退，客户端与服务端双端去重并全仓加固 Compose 列表唯一键",
                "校园查询体验修复：解决快速切换班级/教室/前瞻学期时旧响应串台、学期下线刷新列表不同步与前瞻年级下拉显示「大2024」文案问题",
                "网络与云同步加固：区分 404/401/403 不再无效故障转移，为云端响应增加 8 MB 流式上限防 OOM，全面支持协程取消并规范中文错误提示",
                "WebDAV 安全与编码修复：禁用 XML DOCTYPE/实体展开，下载删除强制同源凭据校验，修复含 +/&/#/? 文件名无法下载删除及缺失时间排序错乱",
                "服务端与构建加固：统一 Zod 400 与业务 4xx 错误响应、限流器防键污染与公开只读接口免会话查库；Release 打包缺正式密钥自动拦截",
            ),
            fullNotes = """
                ### 紧急闪退修复
                - 修复在「全校课表」筛选计算机与网络空间安全学院或直接搜索相关班级时的 Compose 重复键闪退问题。
                - 服务端与客户端同步对班级/教室检索结果按业务键稳定去重，全校课表、教室课表、空教室查询与任务中心列表全部升级为下标唯一键。

                ### 校园查询与交互优化
                - 为全校/教室/前瞻异步查询维护独立任务取消与返回归属校验，避免快速点击切换导致旧结果覆盖新页面。
                - 修复学期下线后刷新页面顶部学期与下方班级列表不同步的问题；修复前瞻目标首次加载失败后的空状态死胡同。
                - 修正前瞻课表年级下拉文案为「2024 级」，与结果摘要保持一致。

                ### 网络安全、WebDAV 与解析稳健性
                - 校园接口 404/401/403 不再触发无效节点故障转移，保留真实中文原因；正式包禁止明文回环地址。
                - 云账号接口增加 8 MB 流式响应体上限防止异常响应引发 OOM；支持协程取消，畸形分享码 JSON 显式提示中文错误。
                - WebDAV 禁用 XML DOCTYPE 与外部实体展开，下载/删除严格校验同源后才附带凭据，修复含 `+`、`&`、`#`、`?` 特殊字符备份名的编码与排序问题。
                - 正方课表解析保留诊断字段定位信息，并增强字符串型状态码与原始类型字段容错。

                ### 服务端与工程加固
                - 服务端统一错误分类：参数校验失败返回 400、业务缺档返回 404/422、请求体超限返回 413 中文提示，避免生产环境一律误报 500。
                - 限流器增加清理节流与桶容量上限淘汰；公开只读校园接口改为懒加载会话，不再每次请求同步查询会话库。
                - Release 打包缺少正式签名密钥时默认阻断，升级 AGP 输出文件名配置并扩展 R8 `@Serializable` 保留规则。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.9.0",
            releaseDate = "2026-12-14",
            releaseTitle = "校园周课表网格视图升级与课程胶囊视觉优化",
            highlights = listOf(
                "校园课表周网格视图：全校课表、教室课表与前瞻课表统一升级为首页同款 12 节周课表网格，直观纵览整周排课",
                "重叠排版与交互增强：同节次重叠课程自动支持双列分排或汇总卡片，点击查看详情与完整合班/班级名单，支持视图内临时隐藏与一键恢复",
                "前瞻课表体验升级：筛选区首次出结果后自动折叠腾出可视空间，工具栏支持周次切换、仅看多班共修与周末开关",
                "首页课程胶囊视觉收敛：去除首页课程卡片顶部彩色装饰横条，界面更干净清爽，同时保留非本周虚线与任务角标",
                "前瞻与空教室数据稳定性：修复前瞻课表重复键闪退与空教室快照摘要无数据问题，支持合并同课程不同周次的教师/地点分段",
            ),
            fullNotes = """
                ### 校园课表周网格视图
                - **全校课表**：选择班级后直接进入首页同款只读周课表网格，支持顶部周次与周末切换、12 节时间轴对齐与课程详情查看。
                - **教室课表**：选择教室后以周网格呈现教室占用情况，卡片展示合班摘要与合班数徽标，详情弹窗列出完整合班班级名单。
                - **前瞻课表**：推算完成后筛选面板自动折叠为紧凑摘要栏（可随时展开调整），工具栏支持周次切换、仅看多班共修与周末列开关，卡片标注共修/选修属性并在详情展示来源班级比例。
                - **重叠与临时隐藏**：同节次两门课在列宽充足时双列并排，三门及以上或窄列聚合为汇总卡；支持在只读视图内临时隐藏单门课程并一键恢复。

                ### 首页课程胶囊视觉优化
                - 移除首页周课表课程胶囊顶部的彩色横条并统一上下内边距，让卡片更轻盈通透，同时保留原有主题配色、非本周虚线边框、毛玻璃描边与未完成任务角标。

                ### 稳定性与数据修复
                - 修复前瞻课表相同课程键导致的列表闪退，并修复空教室快照摘要在过期时无数据展示的问题。
                - 合并同一前瞻课程不同周次的教师/地点分段，减少界面冗余。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.8.0",
            releaseDate = "2026-12-09",
            releaseTitle = "强制更新版本：安全加固、数据可靠性与全链路修复",
            highlights = listOf(
                "必须更新：本地数据库结构升级到 v4、云端同步协议改为带版本号的乐观锁、本机凭据改用 AndroidKeyStore 加密，旧版本无法读写新数据",
                "安全加固：登录令牌与 WebDAV 密码改由 AndroidKeyStore AES-GCM 加密保存，更新包在安装前校验签名与应用标识",
                "数据可靠性：修复 sql.js 回退引擎丢失 WAL 数据、逐语句整库重写导致的卡顿，课程批量写入改为单事务替换",
                "云同步：推送快照必须携带 baseRevision，冲突时返回 409 并自动改为拉取，不再出现静默覆盖",
                "日历导出：补齐 RFC 5545 要求的 DTSTAMP、VTIMEZONE 与 75 字节折行，Outlook 等客户端不再错位",
                "体验与稳定性：19 个界面文件文案外置、超大组件拆分、小组件不再阻塞主线程、提醒与免打扰可自检诊断",
            ),
            fullNotes = """
                ### 为什么这次必须更新
                - **数据库结构升级到 v4**：课程表新增星期/节次/周次的库级校验触发器，旧版本打开新库会因为缺少迁移逻辑而报错。
                - **云端同步协议变更**：推送快照必须携带 `baseRevision`，旧客户端不携带会被服务端拒绝（409），无法再上传课表。
                - **本机凭据加密格式变更**：登录状态与 WebDAV 密码改为 `ks1:` 前缀的 AndroidKeyStore 密文，旧版本无法解密。
                因此本版本设为强制更新，更新对话框不可关闭，请务必升级到 v1.8.0 后继续使用。

                ### 安全加固
                - 登录令牌、WebDAV 密码改由 AndroidKeyStore 的 AES-GCM 密钥加密保存，旧明文与 `FB:` 前缀密文会在首次读取时自动迁移。
                - 下载的更新包在安装前校验包名与签名证书，签名不一致或文件不完整会被拒绝。
                - 教务导入窗口只允许停留在 `jwglxt.fjnu.edu.cn`，课表读取增加 15 秒请求超时与 20 秒整体兜底。

                ### 数据与同步
                - 修复 sql.js 回退引擎不读 WAL 导致已提交事务丢失、每条语句整库导出导致界面卡顿的问题。
                - 课程批量替换改为单事务，校验失败时旧数据保持不动。
                - 同步冲突返回 409 并带可读提示，客户端自动改为拉取最新课表。

                ### 规则与导出
                - 学期作息时间不允许为空，缺失时导出会给出明确提示而不是静默跳过。
                - 跨周调休的周次基准统一，取消/调课不再错周。
                - 日历导出补齐 `DTSTAMP`、`VTIMEZONE` 与折行，兼容严格解析器。

                ### 界面与测试
                - 设置、导入预览、课表、今日页等界面文案外置到 `strings.xml`（累计 779 条），便于统一校对。
                - 超大界面文件按职责拆分，周视图拖拽只重绘当前帧。
                - 桌面端 167 项、Android 398 项单元测试与 203 项仪器测试全部通过。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.5.1",
            releaseDate = "2026-10-23",
            releaseTitle = "课表背景壁纸功能全链路修复与体验优化",
            highlights = listOf(
                "课表背景壁纸稳定性修复：修复相册超大图导入时 OOM 与异常崩溃，引入单次流式读取与智能等比安全采样",
                "壁纸更新实时生效：引入版本戳驱动与 StateFlow 全局响应式流，彻底解决更换壁纸后课表界面不刷新的缓存死锁问题",
                "照片旋转自动纠正：引入原生 ExifInterface 读取拍照方向属性，自动纠偏 90°/180°/270° 旋转，竖屏照片不再倒置",
                "全屏沉浸式毛玻璃视觉：开启壁纸后学期表头与周次切换栏自动适配为半透明磨砂质感卡片，消除实色遮挡割裂感",
                "设置界面交互增强：增加选图处理中状态指示、按钮防抖禁用态与操作反馈 Toast 提示，初次开启智能推荐 65% 透明度",
            ),
            fullNotes = """
                ### 课表背景壁纸健壮性修复
                - 彻底解决从系统相册选取高分辨率照片（如 1200 万/4800 万像素实拍照）时由于二次打开 InputStream 导致的权限失效与原图解码分配超大内存触发的 OutOfMemoryError。
                - 增加采样缩放算法与单次流沙箱临时拷贝机制，壁纸选取与保存稳定性达到 100%。
                - 引入原生 EXIF 方向解析器，自动纠正照片旋转角度，避免竖屏拍摄的壁纸在课表上倒立或横向拉伸。

                ### 状态响应式分发与缓存死锁破解
                - 为壁纸配置增设毫秒级版本时间戳（wallpaperUpdatedAt），破除因文件路径字符串固定导致 Compose mutableStateOf 判定未变而不重组的死锁缺陷。
                - 界面 remember 机制同步升级为联合键索引，更换新壁纸或恢复默认无壁纸即刻无感重绘生效。
                - 在设置持久化存储层引入全局 StateFlow 响应式广播，课表界面双重保底秒级感知最新显示选项。

                ### 界面质感与操作体验优化
                - 课表顶部学期卡片与底部周次切换控制条在开启壁纸时自适应调整为带微高光边框的半透明磨砂毛玻璃材质，整屏沉浸感大幅增强。
                - 课表显示设置界面增加异步处理进度状态、禁用态与 Toast 提示，初次开启自动推荐通透的 65% 透明度，毛玻璃效果立竿见影。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.5.0",
            releaseDate = "2026-10-20",
            releaseTitle = "大屏自适应、多规格小组件、壁纸定制与体验优化",
            highlights = listOf(
                "大屏与折叠屏自适应：平板与折叠屏展开态支持双栏课表与侧边导航轨（Navigation Rail）",
                "多规格桌面小部件：新增 2×2 极简当前课程与 4×4 全周微缩网格小部件，支持个性化主题与今天高亮",
                "自定义课表壁纸：支持相册壁纸导入、卡片不透明度平滑调节与动态 WCAG 高对比度文字算法",
                "课程任务与提醒联动：支持作业/考试/实验等待办关联，支持系统日历双向同步与课程前闹钟提醒",
                "上课免打扰与状态胶囊：上课期间自动开启免打扰，通知栏实时展示进行中课程常驻胶囊",
                "全链路强制更新支持：接入服务端版本强制升级标记，弹窗拦截跳过与退出，保障核心更新覆盖",
                "WebDAV 云端备份：支持第三方网盘与 NAS 自动/手动无损备份与多端课表恢复",
                "教务登录输入体验优化：修复登录页面软键盘唤起与连续键入时的视图抖动缺陷，输入平稳流畅",
            ),
            fullNotes = """
                ### 大屏与多端响应式体验
                - 针对平板与折叠屏大屏展开态（宽度 ≥ 840dp），自动呈现双栏自适应课表（左侧今日时间轴与快捷入口 + 右侧全周网格）。
                - 大屏下底部导航自动收折为左侧垂直导航轨（Navigation Rail），充分释放横向阅读空间。

                ### 桌面小组件与个性化壁纸
                - 新增 2×2 极简聚焦小部件，实时呈现进行中课程、下一节预告与明日首节卡片。
                - 新增 4×4 全周微缩课表部件，支持 7 列 5 时段色块网格纵览整周排课与当天高亮。
                - 课表显示设置支持从相册选择个性化背景壁纸，结合半透明卡片与毛玻璃视觉。
                - 内置动态 WCAG 文字对比度计算算法，无论暗色还是亮色壁纸，课表字迹均清晰易读。

                ### 日程同步与上课体验
                - 支持将课程日程无缝同步至系统日历，课前支持独立通知与系统闹钟精准提醒。
                - 上课自动免打扰模式与通知栏常驻课程状态胶囊，专注课堂不被打扰。
                - 课程关联待办清单：支持作业、考试、实验、报告等多类型任务追踪。

                ### 强制更新支持与系统维护
                - 客户端全面对接服务端重要发布标记，支持接收并识别 `forceUpdate` 属性。
                - 触发强制更新时弹窗展示高优先级警示标语，禁用外部点击与返回键退出，隐藏“稍后再说”和“稍后安装”按钮，确保关键功能升级即时就绪。

                ### 云端备份与教务登录修复
                - 支持 WebDAV 云端备份与恢复，跨设备数据迁移轻松安全。
                - 彻底修复教务系统登录 WebView 在软键盘唤起与连续键入时的异常上下抖动问题。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.2.0",
            releaseDate = "2026-10-15",
            releaseTitle = "课表功能扩展、桌面小组件与外观主题",
            highlights = listOf(
                "响应式今日课表：顶部动态展示公历与周次，实时计算已下课、进行中与即将开始状态",
                "4×2 桌面小组件：无需启动 App 即可在桌面直接查看今日待上课程及明日预告",
                "课表高级视图：支持隐藏周末五天排版、周日起始日历排布以及显示课程全名开关",
                "独立外观主题：支持跟随系统、浅色模式与深色模式持久化无缝切换",
                "关于与开源合规：内置依赖许可证搜索浏览、设备运行环境信息与隐私离线声明",
                "交互细节精修：平滑手势切周、空周居中提示、复制课程表单触底优化与已下课卡片阴影重构",
            ),
            fullNotes = """
                ### 课表显示与高级排版
                - 支持在设置中开启“显示课程全名”，长课程名不再被强制省略号截断。
                - 优化周课表空周展示，无课提示居中卡片呈现，精简右下角多余悬浮加号按钮。
                - 支持“隐藏周末（仅显示工作日五天）”与“周日为第一列”高级日历排版视图。
                - 手势横向切周重构，实现同帧原子状态置换，消除切周过渡视觉闪烁。

                ### 今日课表与桌面小组件
                - 重构今日课表（Today）响应式时间流，高亮正在进行的课程，展示下课倒计时。
                - 新增 4×2 标准规格桌面小组件，随系统日期与应用课表实时联动刷新。
                - 优化复制为手动课程弹窗滑动触底平稳度，消除嵌套滚动死循环。
                - 优化已下课课程卡片透明度与硬件加速阴影渲染，消除边缘暗环。

                ### 外观主题与合规
                - 设置中增加“外观主题”分组，支持系统默认、浅色、深色模式三选一即时生效。
                - 新增“关于与帮助”页面，展示系统运行环境（Android 版本、芯片 ABI）及开源合规声明。
                - 页面顶部统一状态栏安全区基线，消除多层嵌套造成的额外边距。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.1.0",
            releaseDate = "2026-10-13",
            releaseTitle = "Material 3 视觉重构与在线更新分发",
            highlights = listOf(
                "Material 3 现代界面重构：8 组莫兰迪专属色板，纯色极简卡片与平滑切周过渡动效",
                "结构化课程详情抽屉：28dp 大圆角底栏抽屉，按基本信息、时间地点、周次与来源分块呈现",
                "在线更新与流式下载：支持自动检查更新、断点续传、实时进度回显与原生安装器拉起",
                "芯片架构自适应与多源加速：自动匹配 ARM64/x86_64 专版，支持 GitHub/加速镜像/博客多源切换",
            ),
            fullNotes = """
                ### 界面与视觉体验升级
                - Material 3 现代设计重构：对标最新 Material 3 设计规范，重塑应用整体色调体系与层级表现。
                - 莫兰迪专属课程色板：设计 8 组高对比、柔和通透的莫兰迪调色板，根据课程名称哈希稳定映射。
                - 纯色极简课程卡片：去除传统竖条遮挡，采用纯色背景平铺填充，提升排版信息密度。
                - 平滑切周过渡动效：网格引入 AnimatedContent 动效曲线，随滑动方向自适应横向位移。
                - 结构化课程详情抽屉：采用 28dp 大圆角抽屉分块展示课程详细信息。

                ### 在线检查更新与分发体系
                - 在设置页提供“检查新版本”入口，支持安装包体积与更新说明格式化展示。
                - 后台流式下载器：支持大文件分片流式下载、断点安全写入与重定向跟踪。
                - 原生包安装器调起：基于 FileProvider 安全生成 APK 内容 URI，一键唤起系统安装器。
                - 芯片架构（ABI）智能匹配：遵循 ARM64-v8a -> x86_64 -> Universal 调度算法下载专版。
                - 多镜像加速：内置 GitHub 官方直连、加速镜像与个人博客私有高速源切换。
            """.trimIndent(),
        ),
        ChangelogEntry(
            versionName = "1.0.0",
            releaseDate = "2026-09-27",
            releaseTitle = "首发版本：正方教务导入与离线课表",
            highlights = listOf(
                "福建师范大学正方教务系统适配：支持安全登录导入、冲突预检与离散教学周次精确解析",
                "全屏周课表网格：自适应标准 7 天 8 节排版，跨节合并与毫秒级离线冷启动",
                "学期周期管理：自定义开学日期、总教学周数及当前周次智能推算，支持深浅色模式跟随",
            ),
            fullNotes = """
                ### 正方教务系统适配（福建师范大学）
                - 教务系统在线导入：专属适配福建师范大学正方教务系统（zftal 架构），支持学号安全登录与课表解析。
                - 智能预检与冲突处理：导入前提供完整课程信息预览，智能识别时间重叠与课程冲突。
                - 离散周次精确映射：支持单双周、跳周、起止周次等复杂离散教学周次解析。
                - 批次事务化存储：支持增量同步与全量覆盖重导，确保本地数据一致性。

                ### 课表核心视图与设置
                - 全屏周课表网格：自适应标准 7 天 8 节课表网格，跨节次课程自动合并呈现。
                - 离线优先架构：基于 Room 数据库本地持久化存储，无需联网即可毫秒级冷启动。
                - 学期周期管理：支持自定义学期开学日期、总教学周数及当前周次推算。
                - 系统主题跟随：支持系统深色模式与浅色模式无缝自适应切换。
            """.trimIndent(),
        ),
    )

    /**
     * Merges bundled historical changelogs with remote update information.
     * If [remoteInfo] represents a strictly newer version than current app,
     * prepends a remote [ChangelogEntry] with [ChangelogEntry.isRemoteNew] set to true.
     */
    fun mergeWithRemoteUpdate(
        remoteInfo: AppUpdateInfo?,
        currentVersion: String = BuildConfig.VERSION_NAME,
    ): List<ChangelogEntry> {
        if (remoteInfo == null) return bundledChangelogs

        val hasNewVersion = remoteInfo.hasUpdate || VersionComparator.isNewer(remoteInfo.latestVersionName, currentVersion)
        if (!hasNewVersion) return bundledChangelogs

        val parsedHighlights = parseHighlights(remoteInfo.releaseNotes)
        val highlights = if (parsedHighlights.isNotEmpty()) {
            parsedHighlights.take(6)
        } else {
            listOf(remoteInfo.releaseNotes.take(120).trim())
        }

        val remoteEntry = ChangelogEntry(
            versionName = remoteInfo.latestVersionName,
            releaseDate = remoteInfo.publishedAt ?: "最新云端版本",
            releaseTitle = remoteInfo.releaseTitle.ifBlank { "v${remoteInfo.latestVersionName} 新版本发布" },
            highlights = highlights,
            fullNotes = remoteInfo.releaseNotes,
            isRemoteNew = true,
            remoteUpdateInfo = remoteInfo,
        )

        // Filter out any bundled entry that might have the same version name to avoid duplicates
        val filteredBundled = bundledChangelogs.filter { it.versionName != remoteEntry.versionName }
        return listOf(remoteEntry) + filteredBundled
    }
}
