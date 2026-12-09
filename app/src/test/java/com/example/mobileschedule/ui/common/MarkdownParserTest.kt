package com.example.mobileschedule.ui.common

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MarkdownParserTest {

    // ------------------------------------------------------------------
    // 标题
    // ------------------------------------------------------------------

    @Test
    fun parseHeadings_levelsAndTrailingMarks() {
        val blocks = parseMarkdownBlocks(
            """
            # 一级标题
            ## 二级标题
            ### 三级标题
            #### 四级标题
            ##### 五级标题（按四级渲染）
            ## 带结尾井号的标题 ##
            """.trimIndent(),
        )

        assertEquals(6, blocks.size)
        assertEquals(MarkdownBlock.Heading(1, "一级标题"), blocks[0])
        assertEquals(MarkdownBlock.Heading(2, "二级标题"), blocks[1])
        assertEquals(MarkdownBlock.Heading(3, "三级标题"), blocks[2])
        assertEquals(MarkdownBlock.Heading(4, "四级标题"), blocks[3])
        assertEquals(MarkdownBlock.Heading(5, "五级标题（按四级渲染）"), blocks[4])
        assertEquals(MarkdownBlock.Heading(2, "带结尾井号的标题"), blocks[5])
    }

    @Test
    fun parseHeadings_headingWithoutSpaceIsParagraph() {
        val blocks = parseMarkdownBlocks("#没有空格的井号行")

        assertEquals(listOf(MarkdownBlock.Paragraph("#没有空格的井号行")), blocks)
    }

    // ------------------------------------------------------------------
    // 列表
    // ------------------------------------------------------------------

    @Test
    fun parseUnorderedList_allBulletMarkers() {
        val blocks = parseMarkdownBlocks(
            """
            - 短横线项
            * 星号项
            + 加号项
            • 圆点项
            """.trimIndent(),
        )

        assertEquals(1, blocks.size)
        val list = blocks[0] as MarkdownBlock.ListBlock
        assertEquals(4, list.items.size)
        assertEquals(
            listOf("短横线项", "星号项", "加号项", "圆点项"),
            list.items.map { it.text },
        )
        assertTrue(list.items.all { it.kind == MarkdownListKind.Bullet })
        assertTrue(list.items.all { it.level == 0 })
    }

    @Test
    fun parseOrderedList_preservesNumbers() {
        val blocks = parseMarkdownBlocks(
            """
            1. 第一项
            2. 第二项
            3. 第三项
            """.trimIndent(),
        )

        val list = blocks.single() as MarkdownBlock.ListBlock
        assertEquals(listOf(1, 2, 3), list.items.map { it.order })
        assertEquals(listOf("第一项", "第二项", "第三项"), list.items.map { it.text })
        assertTrue(list.items.all { it.kind == MarkdownListKind.Ordered })
    }

    @Test
    fun parseList_twoAndFourSpaceNesting() {
        val blocks = parseMarkdownBlocks(
            """
            - 一级 A
              - 二级 A1
              - 二级 A2
                - 三级 A2a
            - 一级 B
            """.trimIndent(),
        )

        val list = blocks.single() as MarkdownBlock.ListBlock
        assertEquals(2, list.items.size)

        val first = list.items[0]
        assertEquals("一级 A", first.text)
        assertEquals(2, first.children.size)
        assertEquals(listOf("二级 A1", "二级 A2"), first.children.map { it.text })

        val deepest = first.children[1].children.single()
        assertEquals("三级 A2a", deepest.text)
        assertEquals(2, deepest.level)

        val second = list.items[1]
        assertEquals("一级 B", second.text)
        assertTrue(second.children.isEmpty())
    }

    @Test
    fun parseNestedOrderedUnderBullet() {
        val blocks = parseMarkdownBlocks(
            """
            1. 第一层
              1. 子项一
              2. 子项二
            2. 第二层
            """.trimIndent(),
        )

        val list = blocks.single() as MarkdownBlock.ListBlock
        assertEquals(2, list.items.size)
        assertEquals(listOf(1, 2), list.items.map { it.order })
        assertEquals(listOf("子项一", "子项二"), list.items[0].children.map { it.text })
        assertEquals(listOf(1, 2), list.items[0].children.map { it.order })
    }

    @Test
    fun parseTaskList_checkedAndUnchecked() {
        val blocks = parseMarkdownBlocks(
            """
            - [x] 已完成的任务
            - [ ] 待完成的任务
            - [X] 大写已完成
            """.trimIndent(),
        )

        val list = blocks.single() as MarkdownBlock.ListBlock
        assertEquals(3, list.items.size)
        assertEquals(MarkdownListKind.TaskChecked, list.items[0].kind)
        assertEquals("已完成的任务", list.items[0].text)
        assertEquals(MarkdownListKind.TaskUnchecked, list.items[1].kind)
        assertEquals("待完成的任务", list.items[1].text)
        assertEquals(MarkdownListKind.TaskChecked, list.items[2].kind)
        assertEquals("大写已完成", list.items[2].text)
    }

    @Test
    fun parseList_lazyContinuationJoinsIntoPreviousItem() {
        val blocks = parseMarkdownBlocks(
            """
            - 第一条项目文字较长
            继续在同一行显示
            - 第二条
            """.trimIndent(),
        )

        val list = blocks.single() as MarkdownBlock.ListBlock
        assertEquals(2, list.items.size)
        assertEquals("第一条项目文字较长继续在同一行显示", list.items[0].text)
    }

    // ------------------------------------------------------------------
    // 行内样式
    // ------------------------------------------------------------------

    @Test
    fun inlineBold_bothMarkers() {
        assertEquals(
            listOf(MarkdownInlineSpan("加粗文本", bold = true)),
            parseInlineMarkdown("**加粗文本**"),
        )
        assertEquals(
            listOf(MarkdownInlineSpan("下划线加粗", bold = true)),
            parseInlineMarkdown("__下划线加粗__"),
        )
    }

    @Test
    fun inlineItalic_bothMarkers() {
        assertEquals(
            listOf(MarkdownInlineSpan("斜体文本", italic = true)),
            parseInlineMarkdown("*斜体文本*"),
        )
        assertEquals(
            listOf(MarkdownInlineSpan("下划线斜体", italic = true)),
            parseInlineMarkdown("_下划线斜体_"),
        )
    }

    @Test
    fun inlineCode_usesMonospaceFlag() {
        assertEquals(
            listOf(MarkdownInlineSpan("forceUpdate", code = true)),
            parseInlineMarkdown("`forceUpdate`"),
        )
    }

    @Test
    fun inlineStrikethrough() {
        assertEquals(
            listOf(MarkdownInlineSpan("已废弃写法", strikethrough = true)),
            parseInlineMarkdown("~~已废弃写法~~"),
        )
    }

    @Test
    fun inlineLink_keepsLabelAndUrlSeparated() {
        val spans = parseInlineMarkdown("详见 [更新说明](https://example.com/releases/v1.6.0) 文档")

        assertEquals(3, spans.size)
        assertEquals(MarkdownInlineSpan("详见 "), spans[0])
        assertEquals(
            MarkdownInlineSpan("更新说明", linkUrl = "https://example.com/releases/v1.6.0"),
            spans[1],
        )
        assertEquals(MarkdownInlineSpan(" 文档"), spans[2])
        assertTrue(spans.none { it.text.contains("https://") && it.linkUrl == null })
    }

    @Test
    fun inlineImage_rendersAltTextAsLink() {
        val spans = parseInlineMarkdown("![课表截图](https://example.com/shot.png)")

        assertEquals(
            listOf(MarkdownInlineSpan("课表截图", linkUrl = "https://example.com/shot.png")),
            spans,
        )
    }

    @Test
    fun inlineBareUrl_isAutoLinked() {
        val spans = parseInlineMarkdown("下载地址 https://example.com/app.apk 可用")

        val link = spans.single { it.linkUrl != null }
        assertEquals("https://example.com/app.apk", link.text)
        assertEquals("https://example.com/app.apk", link.linkUrl)
    }

    @Test
    fun inlineMixedStyles_inSingleLine() {
        val text = "**加粗**、*斜体*、`代码`、~~删除~~"
        val spans = parseInlineMarkdown(text)

        assertEquals(
            MarkdownInlineSpan("加粗", bold = true),
            spans.first { it.bold },
        )
        assertEquals(
            MarkdownInlineSpan("斜体", italic = true),
            spans.first { it.italic && !it.bold },
        )
        assertEquals(
            MarkdownInlineSpan("代码", code = true),
            spans.first { it.code },
        )
        assertEquals(
            MarkdownInlineSpan("删除", strikethrough = true),
            spans.first { it.strikethrough },
        )
    }

    @Test
    fun inlineBoldItalic_tripleMarker() {
        assertEquals(
            listOf(MarkdownInlineSpan("又粗又斜", bold = true, italic = true)),
            parseInlineMarkdown("***又粗又斜***"),
        )
    }

    @Test
    fun inlineEscapedMarkers_areKeptLiteral() {
        assertEquals(
            listOf(MarkdownInlineSpan("*不是斜体*")),
            parseInlineMarkdown("\\*不是斜体\\*"),
        )
    }

    @Test
    fun inlineSnakeCaseIdentifier_isNotItalic() {
        val spans = parseInlineMarkdown("字段 update_check_flag 保持不变")

        assertTrue(spans.none { it.italic })
        assertEquals("字段 update_check_flag 保持不变", spans.joinToString("") { it.text })
    }

    @Test
    fun inlineUnmatchedMarker_isKeptLiteral() {
        assertEquals(
            listOf(MarkdownInlineSpan("2 * 3 = 6")),
            parseInlineMarkdown("2 * 3 = 6"),
        )
    }

    // ------------------------------------------------------------------
    // 代码块 / 引用 / 分隔线
    // ------------------------------------------------------------------

    @Test
    fun parseFencedCodeBlock_withLanguage() {
        val blocks = parseMarkdownBlocks(
            """
            ```kotlin
            val version = "1.6.0"
              println(version)
            ```
            """.trimIndent(),
        )

        val code = blocks.single() as MarkdownBlock.CodeBlock
        assertEquals("kotlin", code.language)
        assertEquals("val version = \"1.6.0\"\n  println(version)", code.code)
    }

    @Test
    fun parseFencedCodeBlock_withoutLanguageAndInnerMarkdownVerbatim() {
        val blocks = parseMarkdownBlocks(
            """
            ```
            - 这不是列表
            **这不是粗体**
            ```
            """.trimIndent(),
        )

        val code = blocks.single() as MarkdownBlock.CodeBlock
        assertNull(code.language)
        assertEquals("- 这不是列表\n**这不是粗体**", code.code)
    }

    @Test
    fun parseQuoteBlock_multipleLines() {
        val blocks = parseMarkdownBlocks(
            """
            > 第一行引用
            > 第二行引用
            """.trimIndent(),
        )

        assertEquals(
            listOf(MarkdownBlock.Quote(listOf("第一行引用", "第二行引用"))),
            blocks,
        )
    }

    @Test
    fun parseDividers_allThreeStyles() {
        val blocks = parseMarkdownBlocks(
            """
            段落一

            ---

            段落二

            ***

            段落三

            ___
            """.trimIndent(),
        )

        assertEquals(6, blocks.size)
        assertEquals(MarkdownBlock.Paragraph("段落一"), blocks[0])
        assertEquals(MarkdownBlock.Divider, blocks[1])
        assertEquals(MarkdownBlock.Paragraph("段落二"), blocks[2])
        assertEquals(MarkdownBlock.Divider, blocks[3])
        assertEquals(MarkdownBlock.Paragraph("段落三"), blocks[4])
        assertEquals(MarkdownBlock.Divider, blocks[5])
    }

    @Test
    fun parseDivider_isNotConfusedWithBoldLine() {
        val blocks = parseMarkdownBlocks("**整行加粗**")

        assertEquals(listOf(MarkdownBlock.Paragraph("**整行加粗**")), blocks)
    }

    // ------------------------------------------------------------------
    // 段落与换行
    // ------------------------------------------------------------------

    @Test
    fun parseParagraph_mergesSoftLineBreaksAndSplitsOnBlankLines() {
        val blocks = parseMarkdownBlocks("第一段第一行\n第一段第二行\n\n第二段")

        assertEquals(
            listOf(
                MarkdownBlock.Paragraph("第一段第一行第一段第二行"),
                MarkdownBlock.Paragraph("第二段"),
            ),
            blocks,
        )
    }

    @Test
    fun parseParagraph_englishLinesKeepSingleSpace() {
        val blocks = parseMarkdownBlocks("first line\nsecond line")

        assertEquals(listOf(MarkdownBlock.Paragraph("first line second line")), blocks)
    }

    @Test
    fun parseHandlesCrlfAndLfEqually() {
        val crlf = "## 标题\r\n\r\n- 项目一\r\n- 项目二\r\n"
        val lf = "## 标题\n\n- 项目一\n- 项目二\n"

        assertEquals(parseMarkdownBlocks(lf), parseMarkdownBlocks(crlf))
    }

    @Test
    fun parseBlankInput_returnsEmptyList() {
        assertTrue(parseMarkdownBlocks("").isEmpty())
        assertTrue(parseMarkdownBlocks("   \n\n \t ").isEmpty())
    }

    // ------------------------------------------------------------------
    // 纯文本导出
    // ------------------------------------------------------------------

    @Test
    fun plainText_stripsMarkdownSyntax() {
        val markdown = """
            ### 本次更新
            - **壁纸**：支持相册导入
            - 修复 `forceUpdate` 解析
            详见 [更新说明](https://example.com/r/v1.6.0)
        """.trimIndent()

        val plain = markdownToPlainText(markdown)

        assertTrue(plain.contains("本次更新"))
        assertTrue(plain.contains("壁纸：支持相册导入"))
        assertTrue(plain.contains("修复 forceUpdate 解析"))
        assertTrue(plain.contains("[更新说明]").not())
        assertTrue(plain.contains("更新说明"))
        assertTrue(plain.contains("### ").not())
        assertTrue(plain.contains("**").not())
        assertTrue(plain.contains("`").not())
    }

    // ------------------------------------------------------------------
    // 真实 GitHub Release Notes 风格
    // ------------------------------------------------------------------

    @Test
    fun parseRealWorldGithubReleaseNotes() {
        val markdown = """
            ## v1.6.0 课表升级与日程云同步

            ### 🚀 新特性

            - **课表背景壁纸**：支持从相册导入，自动纠正 EXIF 方向
            - 新增 `2×2` 极简桌面小组件
              - 支持个性化主题配色
              - 支持今日高亮
            - 支持 [WebDAV 云端备份](https://example.com/docs/webdav)

            ### 🐛 问题修复

            1. 修复 `forceUpdate` 为 `null` 时弹窗崩溃
            2. 修复深色模式下文字对比度过低

            ### 📋 升级清单

            - [x] 检查下载源
            - [ ] 重启应用

            > 提示：本次为重要更新，建议尽快升级。

            ---

            ```json
            {"version": "1.6.0", "abi": "arm64-v8a"}
            ```

            完整说明见 https://example.com/releases/v1.6.0
        """.trimIndent()

        val blocks = parseMarkdownBlocks(markdown)

        assertEquals(MarkdownBlock.Heading(2, "v1.6.0 课表升级与日程云同步"), blocks[0])
        assertEquals(MarkdownBlock.Heading(3, "🚀 新特性"), blocks[1])

        val features = blocks[2] as MarkdownBlock.ListBlock
        assertEquals(3, features.items.size)
        assertEquals("**课表背景壁纸**：支持从相册导入，自动纠正 EXIF 方向", features.items[0].text)
        assertEquals(2, features.items[1].children.size)
        assertEquals("支持今日高亮", features.items[1].children[1].text)
        assertTrue(features.items[2].text.contains("[WebDAV 云端备份](https://example.com/docs/webdav)"))

        assertEquals(MarkdownBlock.Heading(3, "🐛 问题修复"), blocks[3])

        val fixes = blocks[4] as MarkdownBlock.ListBlock
        assertEquals(listOf(1, 2), fixes.items.map { it.order })
        assertEquals("修复 `forceUpdate` 为 `null` 时弹窗崩溃", fixes.items[0].text)

        assertEquals(MarkdownBlock.Heading(3, "📋 升级清单"), blocks[5])

        val checklist = blocks[6] as MarkdownBlock.ListBlock
        assertEquals(MarkdownListKind.TaskChecked, checklist.items[0].kind)
        assertEquals(MarkdownListKind.TaskUnchecked, checklist.items[1].kind)

        assertEquals(MarkdownBlock.Quote(listOf("提示：本次为重要更新，建议尽快升级。")), blocks[7])
        assertEquals(MarkdownBlock.Divider, blocks[8])

        val code = blocks[9] as MarkdownBlock.CodeBlock
        assertEquals("json", code.language)
        assertEquals("{\"version\": \"1.6.0\", \"abi\": \"arm64-v8a\"}", code.code)

        assertEquals(
            MarkdownBlock.Paragraph("完整说明见 https://example.com/releases/v1.6.0"),
            blocks[10],
        )
        assertEquals(11, blocks.size)

        // 标题块去掉了 # 记号，行内解析也不会残留 Markdown 标记
        val headingBlock = blocks[0] as MarkdownBlock.Heading
        assertEquals("v1.6.0 课表升级与日程云同步", markdownInlineToPlainText(headingBlock.text))
    }

    @Test
    fun parseRealWorldBulletOnlyReleaseNotes() {
        // 兼容历史数据中直接使用 • 圆点的更新说明
        val markdown = """
            • 新增日历双向同步服务
            • 优化今日课表桌面组件动效
            • 提升教务离散周次解析速度
        """.trimIndent()

        val list = parseMarkdownBlocks(markdown).single() as MarkdownBlock.ListBlock
        assertEquals(3, list.items.size)
        assertEquals("新增日历双向同步服务", list.items[0].text)
        assertEquals("提升教务离散周次解析速度", list.items[2].text)
    }

    @Test
    fun parseBundledChangelogFixture_producesHeadingsAndLists() {
        // 与 ChangelogRepository.bundledChangelogs 中 fullNotes 的书写风格一致
        val markdown = """
            ### 大屏与多端响应式体验
            - 针对平板与折叠屏大屏展开态（宽度 ≥ 840dp），自动呈现双栏自适应课表。
            - 大屏下底部导航自动收折为左侧垂直导航轨（Navigation Rail），充分释放横向阅读空间。

            ### 桌面小组件与个性化壁纸
            - 新增 2×2 极简聚焦小部件，实时呈现进行中课程、下一节预告与明日首节卡片。
            - 课表显示设置支持从相册选择个性化背景壁纸，结合半透明卡片与毛玻璃视觉。
        """.trimIndent()

        val blocks = parseMarkdownBlocks(markdown)

        assertEquals(4, blocks.size)
        assertEquals(MarkdownBlock.Heading(3, "大屏与多端响应式体验"), blocks[0])
        assertEquals(2, (blocks[1] as MarkdownBlock.ListBlock).items.size)
        assertEquals(MarkdownBlock.Heading(3, "桌面小组件与个性化壁纸"), blocks[2])
        assertEquals(2, (blocks[3] as MarkdownBlock.ListBlock).items.size)
    }

    @Test
    fun parseLists_deepNestingIsCappedButTextIsKept() {
        // 服务端下发的更新说明若被构造成超深嵌套，递归会爆栈、缩进会把文字挤出屏幕
        val markdown = buildString {
            repeat(20) { index ->
                append("  ".repeat(index))
                append("- 第 ${index + 1} 层\n")
            }
        }

        val blocks = parseMarkdownBlocks(markdown.trimEnd())
        val roots = (blocks.single() as MarkdownBlock.ListBlock).items
        var node = roots.single()
        var depth = 0
        while (node.children.isNotEmpty()) {
            node = node.children.single()
            depth += 1
        }

        assertEquals(8, depth)
        assertEquals(8, node.level)
        assertTrue(node.children.isEmpty())
        assertEquals("第 9 层", node.text)
    }
}
