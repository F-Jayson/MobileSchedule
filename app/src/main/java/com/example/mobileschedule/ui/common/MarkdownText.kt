package com.example.mobileschedule.ui.common

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/*
 * 轻量 Markdown 渲染组件（无第三方依赖）。
 *
 * 分为两层：
 *  1. 纯函数解析层：[parseMarkdownBlocks]、[parseInlineMarkdown]、[markdownToPlainText]，
 *     不依赖 Android / Compose 运行时，可直接在 JVM 单元测试中验证。
 *  2. Compose 渲染层：[MarkdownText]，把解析结果绘制为分级标题、悬挂缩进列表、
 *     复选框、引用卡片、代码块、分隔线与行内富文本。
 *
 * 支持范围以 GitHub Release Notes / 应用更新说明的常见写法为准：
 *  - 标题 `#` ~ `####`（更多层级按 4 级处理）
 *  - 无序列表 `- * + •`、有序列表 `1. / 1)`、2/4 空格嵌套、任务列表 `- [x] / - [ ]`
 *  - 行内 `**粗体**`、`__粗体__`、`*斜体*`、`_斜体_`、`` `代码` ``、`~~删除线~~`、`[文字](链接)`
 *  - 围栏代码块 ```lang、引用块 `>`、分隔线 `--- / *** / ___`、普通段落
 */

// ---------------------------------------------------------------------------
// 数据模型
// ---------------------------------------------------------------------------

/** 块级 Markdown 元素。 */
sealed interface MarkdownBlock {
    /** 标题，[level] 为 1~6（渲染层按 1~4 分级，5 及以上按 4 级处理）。 */
    data class Heading(val level: Int, val text: String) : MarkdownBlock

    /** 普通段落，连续软换行已合并为一行。 */
    data class Paragraph(val text: String) : MarkdownBlock

    /** 列表（无序 / 有序 / 任务列表可混合，支持嵌套）。 */
    data class ListBlock(val items: List<MarkdownListItem>) : MarkdownBlock

    /** 引用块，[lines] 为去掉 `>` 前缀后的逐行内容。 */
    data class Quote(val lines: List<String>) : MarkdownBlock

    /** 围栏代码块，[language] 可能为空。 */
    data class CodeBlock(val language: String?, val code: String) : MarkdownBlock

    /** 分隔线（`---` / `***` / `___`）。 */
    data object Divider : MarkdownBlock
}

/** 列表项类型。 */
enum class MarkdownListKind {
    Bullet,
    Ordered,
    TaskChecked,
    TaskUnchecked,
}

/**
 * 列表项。[level] 为书写时的缩进层级（0 开始，每 2 个空格算一级），
 * [children] 为更深缩进的子项，[order] 仅在 [MarkdownListKind.Ordered] 时有意义。
 */
data class MarkdownListItem(
    val text: String,
    val kind: MarkdownListKind = MarkdownListKind.Bullet,
    val level: Int = 0,
    val order: Int = 0,
    val children: List<MarkdownListItem> = emptyList(),
)

/** 行内样式片段，相邻且样式相同的片段会在解析时自动合并。 */
data class MarkdownInlineSpan(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val code: Boolean = false,
    val strikethrough: Boolean = false,
    val linkUrl: String? = null,
)

// ---------------------------------------------------------------------------
// 块级解析
// ---------------------------------------------------------------------------

private val HeadingRegex = Regex("""^(#{1,6})\s+(.*)$""")
private val OrderedItemRegex = Regex("""^(\s*)(\d{1,9})[.)]\s+(.*)$""")
private val BulletItemRegex = Regex("""^(\s*)([-*+•])\s+(.*)$""")
private val TaskItemRegex = Regex("""^\[([ xX])]\s+(.*)$""")
private val FenceRegex = Regex("""^(`{3,}|~{3,})\s*([^`]*)$""")
private val TrailingHeadingMarksRegex = Regex("""\s+#+$""")

/** 解析 Markdown 文本为块级元素列表。对空文本返回空列表。 */
fun parseMarkdownBlocks(markdown: String): List<MarkdownBlock> {
    val blocks = mutableListOf<MarkdownBlock>()
    if (markdown.isBlank()) return blocks

    val normalized = markdown.replace("\r\n", "\n").replace('\r', '\n')
    val lines = normalized.split('\n')

    val paragraphLines = mutableListOf<String>()
    val listDrafts = mutableListOf<ListDraft>()
    var pendingBlankLine = false

    fun flushParagraph() {
        if (paragraphLines.isNotEmpty()) {
            blocks += MarkdownBlock.Paragraph(joinSoftLines(paragraphLines))
            paragraphLines.clear()
        }
    }

    fun flushList() {
        if (listDrafts.isNotEmpty()) {
            blocks += MarkdownBlock.ListBlock(nestListDrafts(listDrafts))
            listDrafts.clear()
        }
    }

    fun flushAll() {
        flushParagraph()
        flushList()
        pendingBlankLine = false
    }

    var index = 0
    while (index < lines.size) {
        val line = lines[index]
        val trimmed = line.trim()

        if (trimmed.isEmpty()) {
            flushParagraph()
            pendingBlankLine = true
            index++
            continue
        }

        // 围栏代码块（``` 或 ~~~）
        val fenceMatch = FenceRegex.matchEntire(trimmed)
        if (fenceMatch != null) {
            flushAll()
            val fenceChars = fenceMatch.groupValues[1]
            val language = fenceMatch.groupValues[2].trim().ifBlank { null }
            val codeLines = mutableListOf<String>()
            index++
            while (index < lines.size && !isClosingFence(lines[index].trim(), fenceChars)) {
                codeLines += lines[index]
                index++
            }
            // 跳过结束围栏（若已到文末则自然结束）
            if (index < lines.size) index++
            blocks += MarkdownBlock.CodeBlock(language = language, code = codeLines.joinToString("\n"))
            continue
        }

        // 标题
        val headingMatch = HeadingRegex.matchEntire(trimmed)
        if (headingMatch != null) {
            flushAll()
            val level = headingMatch.groupValues[1].length.coerceIn(1, 6)
            val headingText = headingMatch.groupValues[2].replace(TrailingHeadingMarksRegex, "").trim()
            if (headingText.isNotEmpty()) {
                blocks += MarkdownBlock.Heading(level = level, text = headingText)
            }
            index++
            continue
        }

        // 分隔线
        if (isDivider(trimmed)) {
            flushAll()
            blocks += MarkdownBlock.Divider
            index++
            continue
        }

        // 引用块
        if (trimmed.startsWith(">")) {
            flushAll()
            val quoteLines = mutableListOf<String>()
            var cursor = index
            while (cursor < lines.size) {
                val quoteLine = lines[cursor].trim()
                if (quoteLine.isEmpty() || !quoteLine.startsWith(">")) break
                val content = quoteLine.removePrefix(">").removePrefix(" ").trim()
                if (content.isNotEmpty()) quoteLines += content
                cursor++
            }
            if (quoteLines.isEmpty()) {
                blocks += MarkdownBlock.Paragraph(trimmed)
            } else {
                blocks += MarkdownBlock.Quote(quoteLines)
            }
            index = cursor
            continue
        }

        // 列表项
        val orderedMatch = OrderedItemRegex.matchEntire(line)
        val bulletMatch = if (orderedMatch == null) BulletItemRegex.matchEntire(line) else null
        if (orderedMatch != null) {
            flushParagraph()
            pendingBlankLine = false
            val indent = expandTabs(orderedMatch.groupValues[1]).length
            listDrafts += ListDraft(
                level = indent / 2,
                kind = MarkdownListKind.Ordered,
                order = orderedMatch.groupValues[2].toIntOrNull() ?: 1,
                text = orderedMatch.groupValues[3].trim(),
            )
            index++
            continue
        }
        if (bulletMatch != null) {
            flushParagraph()
            pendingBlankLine = false
            val indent = expandTabs(bulletMatch.groupValues[1]).length
            var itemText = bulletMatch.groupValues[3].trim()
            var kind = MarkdownListKind.Bullet
            val taskMatch = TaskItemRegex.matchEntire(itemText)
            if (taskMatch != null) {
                kind = if (taskMatch.groupValues[1].equals("x", ignoreCase = true)) {
                    MarkdownListKind.TaskChecked
                } else {
                    MarkdownListKind.TaskUnchecked
                }
                itemText = taskMatch.groupValues[2].trim()
            }
            listDrafts += ListDraft(level = indent / 2, kind = kind, order = 0, text = itemText)
            index++
            continue
        }

        // 普通文本：列表内的懒续行 / 段落正文
        if (listDrafts.isNotEmpty() && !pendingBlankLine) {
            val lastDraft = listDrafts.last()
            listDrafts[listDrafts.lastIndex] = lastDraft.copy(
                text = joinSoftLines(listOf(lastDraft.text, trimmed)),
            )
        } else {
            if (listDrafts.isNotEmpty()) flushList()
            paragraphLines += trimmed
            pendingBlankLine = false
        }
        index++
    }

    flushAll()
    return blocks
}

private data class ListDraft(
    val level: Int,
    val kind: MarkdownListKind,
    val order: Int,
    val text: String,
)

private class ListDraftNode(val draft: ListDraft) {
    val children = mutableListOf<ListDraftNode>()

    /**
     * 转为渲染用的列表项。
     *
     * `depth` 会直接决定缩进量，服务端下发的更新说明若被构造成几千层嵌套，
     * 递归会爆栈、缩进也会把文字挤出屏幕，因此超过 [MAX_LIST_DEPTH] 后不再下钻，
     * 多余层级的内容按同级渲染（信息不丢，只是不再缩进）。
     */
    fun toItem(depth: Int = 0): MarkdownListItem = MarkdownListItem(
        text = draft.text,
        kind = draft.kind,
        level = depth.coerceAtMost(MAX_LIST_DEPTH),
        order = draft.order,
        children = if (depth >= MAX_LIST_DEPTH) {
            emptyList()
        } else {
            children.map { it.toItem(depth + 1) }
        },
    )
}

/** 列表最大嵌套层级；再深的层级只影响缩进，没有实际阅读价值。 */
private const val MAX_LIST_DEPTH = 8

private fun nestListDrafts(drafts: List<ListDraft>): List<MarkdownListItem> {
    val roots = mutableListOf<ListDraftNode>()
    val stack = mutableListOf<ListDraftNode>()
    drafts.forEach { draft ->
        while (stack.isNotEmpty() && stack.last().draft.level >= draft.level) {
            stack.removeAt(stack.lastIndex)
        }
        val node = ListDraftNode(draft)
        if (stack.isEmpty()) roots += node else stack.last().children += node
        stack += node
    }
    return roots.map { it.toItem() }
}

private fun expandTabs(value: String): String = value.replace("\t", "    ")

private fun isClosingFence(trimmedLine: String, fence: String): Boolean {
    if (trimmedLine.length < 3 || trimmedLine.length < fence.length) return false
    val fenceChar = fence[0]
    return trimmedLine.all { it == fenceChar }
}

private fun isDivider(trimmedLine: String): Boolean {
    val compact = trimmedLine.replace(" ", "")
    if (compact.length < 3) return false
    val first = compact[0]
    if (first != '-' && first != '*' && first != '_') return false
    return compact.all { it == first }
}

/**
 * 合并段落内的软换行：中日韩字符之间直接拼接，其它情况以一个空格分隔，
 * 与 GitHub 上的显示效果保持一致。
 */
private fun joinSoftLines(lines: List<String>): String {
    val builder = StringBuilder()
    lines.forEach { raw ->
        val piece = raw.trim()
        if (piece.isEmpty()) return@forEach
        if (builder.isEmpty()) {
            builder.append(piece)
            return@forEach
        }
        if (needsSpaceBetween(builder[builder.length - 1], piece[0])) builder.append(' ')
        builder.append(piece)
    }
    return builder.toString()
}

private fun needsSpaceBetween(previous: Char, next: Char): Boolean {
    if (previous.isWhitespace() || next.isWhitespace()) return false
    return !(isWideChar(previous) && isWideChar(next))
}

private fun isWideChar(char: Char): Boolean = when (char.code) {
    in 0x2E80..0x9FFF,
    in 0x3000..0x303F,
    in 0xF900..0xFAFF,
    in 0xFE30..0xFE4F,
    in 0xFF00..0xFFEF,
    -> true

    else -> false
}

// ---------------------------------------------------------------------------
// 行内解析
// ---------------------------------------------------------------------------

private data class InlineStyle(
    val bold: Boolean = false,
    val italic: Boolean = false,
    val strikethrough: Boolean = false,
)

private class ParsedLink(val label: String, val url: String?, val end: Int)

/** 解析行内 Markdown 为带样式的片段列表。 */
fun parseInlineMarkdown(text: String): List<MarkdownInlineSpan> {
    if (text.isEmpty()) return emptyList()
    val spans = mutableListOf<MarkdownInlineSpan>()
    parseInlineInto(text, InlineStyle(), null, spans)
    return mergeInlineSpans(spans)
}

private fun mergeInlineSpans(spans: List<MarkdownInlineSpan>): List<MarkdownInlineSpan> {
    val merged = mutableListOf<MarkdownInlineSpan>()
    spans.forEach { span ->
        if (span.text.isEmpty()) return@forEach
        val last = merged.lastOrNull()
        val sameStyle = last != null &&
            last.bold == span.bold &&
            last.italic == span.italic &&
            last.code == span.code &&
            last.strikethrough == span.strikethrough &&
            last.linkUrl == span.linkUrl
        if (last != null && sameStyle) {
            merged[merged.lastIndex] = last.copy(text = last.text + span.text)
        } else {
            merged += span
        }
    }
    return merged
}

private fun parseInlineInto(
    text: String,
    style: InlineStyle,
    linkUrl: String?,
    out: MutableList<MarkdownInlineSpan>,
) {
    val buffer = StringBuilder()

    fun flushBuffer() {
        if (buffer.isNotEmpty()) {
            out += MarkdownInlineSpan(
                text = buffer.toString(),
                bold = style.bold,
                italic = style.italic,
                code = false,
                strikethrough = style.strikethrough,
                linkUrl = linkUrl,
            )
            buffer.setLength(0)
        }
    }

    var i = 0
    while (i < text.length) {
        val char = text[i]
        when {
            // 反斜杠转义
            char == '\\' && i + 1 < text.length -> {
                buffer.append(text[i + 1])
                i += 2
            }

            // 行内代码
            char == '`' -> {
                val run = runLength(text, i, '`')
                val close = findRunClose(text, i + run, '`', run)
                if (close < 0) {
                    buffer.append(text, i, i + run)
                    i += run
                } else {
                    flushBuffer()
                    val code = text.substring(i + run, close).trim()
                    if (code.isNotEmpty()) {
                        out += MarkdownInlineSpan(
                            text = code,
                            bold = style.bold,
                            italic = style.italic,
                            code = true,
                            strikethrough = style.strikethrough,
                            linkUrl = linkUrl,
                        )
                    }
                    i = close + run
                }
            }

            // 删除线
            char == '~' && i + 1 < text.length && text[i + 1] == '~' -> {
                val close = text.indexOf("~~", i + 2)
                if (close < 0) {
                    buffer.append("~~")
                    i += 2
                } else {
                    flushBuffer()
                    parseInlineInto(
                        text = text.substring(i + 2, close),
                        style = style.copy(strikethrough = true),
                        linkUrl = linkUrl,
                        out = out,
                    )
                    i = close + 2
                }
            }

            // 粗体 / 斜体
            char == '*' || char == '_' -> {
                val run = minOf(runLength(text, i, char), 3)
                val canOpen = char != '_' || i == 0 || !isAsciiWordChar(text[i - 1])
                val close = if (canOpen) findEmphasisClose(text, i + run, char, run) else -1
                if (close < 0) {
                    buffer.append(text, i, i + run)
                    i += run
                } else {
                    flushBuffer()
                    val nested = when (run) {
                        1 -> style.copy(italic = true)
                        2 -> style.copy(bold = true)
                        else -> style.copy(bold = true, italic = true)
                    }
                    parseInlineInto(text.substring(i + run, close), nested, linkUrl, out)
                    i = close + run
                }
            }

            // 图片语法：以链接文字的形式呈现替代文本
            char == '!' && i + 1 < text.length && text[i + 1] == '[' -> {
                val link = parseLink(text, i + 1)
                if (link == null) {
                    buffer.append(char)
                    i++
                } else {
                    flushBuffer()
                    parseInlineInto(link.label, style, link.url, out)
                    i = link.end
                }
            }

            // 链接 [文字](地址)
            char == '[' -> {
                val link = parseLink(text, i)
                if (link == null) {
                    buffer.append(char)
                    i++
                } else {
                    flushBuffer()
                    parseInlineInto(link.label, style, link.url, out)
                    i = link.end
                }
            }

            // 自动链接 <https://...>
            char == '<' -> {
                val close = text.indexOf('>', i + 1)
                val candidate = if (close > i) text.substring(i + 1, close) else null
                if (candidate != null && isHttpUrl(candidate)) {
                    flushBuffer()
                    out += MarkdownInlineSpan(
                        text = candidate,
                        bold = style.bold,
                        italic = style.italic,
                        code = false,
                        strikethrough = style.strikethrough,
                        linkUrl = candidate,
                    )
                    i = close + 1
                } else {
                    buffer.append(char)
                    i++
                }
            }

            // 裸链接 https://...
            char == 'h' && isBareUrlStart(text, i) -> {
                val end = scanBareUrlEnd(text, i)
                flushBuffer()
                val url = text.substring(i, end)
                out += MarkdownInlineSpan(
                    text = url,
                    bold = style.bold,
                    italic = style.italic,
                    code = false,
                    strikethrough = style.strikethrough,
                    linkUrl = url,
                )
                i = end
            }

            else -> {
                buffer.append(char)
                i++
            }
        }
    }
    flushBuffer()
}

private fun isHttpUrl(value: String): Boolean =
    value.startsWith("http://") || value.startsWith("https://")

private fun isBareUrlStart(text: String, index: Int): Boolean {
    if (!isHttpUrl(text.substring(index, minOf(index + 8, text.length)))) return false
    if (index == 0) return true
    val previous = text[index - 1]
    return previous.isWhitespace() || previous in "([<\"'（【「《、，：；"
}

private fun scanBareUrlEnd(text: String, start: Int): Int {
    var end = start
    while (end < text.length) {
        val char = text[end]
        if (char.isWhitespace() || char == '<' || char == '>' || char == '"') break
        end++
    }
    while (end > start && text[end - 1] in ".,;:!?，。；：！？、") end--
    if (end > start && text[end - 1] == ')') {
        val slice = text.substring(start, end)
        if (slice.count { it == '(' } < slice.count { it == ')' }) end--
    }
    return if (end > start) end else minOf(start + 4, text.length)
}

private fun parseLink(text: String, start: Int): ParsedLink? {
    if (start >= text.length || text[start] != '[') return null

    var cursor = start
    var depth = 0
    var labelEnd = -1
    while (cursor < text.length) {
        val char = text[cursor]
        if (char == '\\') {
            cursor += 2
            continue
        }
        if (char == '[') {
            depth++
        } else if (char == ']') {
            depth--
            if (depth == 0) {
                labelEnd = cursor
                break
            }
        }
        cursor++
    }
    if (labelEnd < 0 || labelEnd + 1 >= text.length || text[labelEnd + 1] != '(') return null

    var urlCursor = labelEnd + 2
    var parens = 1
    val destination = StringBuilder()
    var destinationEnd = -1
    while (urlCursor < text.length) {
        val char = text[urlCursor]
        if (char == '\\' && urlCursor + 1 < text.length) {
            destination.append(text[urlCursor + 1])
            urlCursor += 2
            continue
        }
        if (char == '(') {
            parens++
            destination.append(char)
        } else if (char == ')') {
            parens--
            if (parens == 0) {
                destinationEnd = urlCursor + 1
                break
            }
            destination.append(char)
        } else {
            destination.append(char)
        }
        urlCursor++
    }
    if (destinationEnd < 0) return null

    val url = normalizeLinkDestination(destination.toString())
    return ParsedLink(
        label = text.substring(start + 1, labelEnd),
        url = url.ifBlank { null },
        end = destinationEnd,
    )
}

private fun normalizeLinkDestination(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed.startsWith("<")) {
        val close = trimmed.indexOf('>')
        if (close > 0) return trimmed.substring(1, close).trim()
    }
    val titleStart = trimmed.indexOfFirst { it == ' ' || it == '\t' || it == '\n' }
    if (titleStart > 0) {
        val rest = trimmed.substring(titleStart).trim()
        val hasTitle = rest.startsWith("\"") || rest.startsWith("'") || rest.startsWith("(")
        if (hasTitle) return trimmed.substring(0, titleStart)
    }
    return trimmed
}

private fun runLength(text: String, start: Int, char: Char): Int {
    var index = start
    while (index < text.length && text[index] == char) index++
    return index - start
}

private fun findRunClose(text: String, from: Int, char: Char, length: Int): Int {
    var index = from
    while (index < text.length) {
        if (text[index] == '\\') {
            index += 2
            continue
        }
        if (text[index] == char) {
            val run = runLength(text, index, char)
            if (run >= length) return index
            index += run
            continue
        }
        index++
    }
    return -1
}

private fun findEmphasisClose(text: String, from: Int, char: Char, length: Int): Int {
    var index = from
    while (index < text.length) {
        if (text[index] == '\\') {
            index += 2
            continue
        }
        if (text[index] == char) {
            val run = runLength(text, index, char)
            val previous = text.getOrNull(index - 1)
            if (run >= length && index > from && previous != null && !previous.isWhitespace()) {
                return index
            }
            index += run
            continue
        }
        index++
    }
    return -1
}

private fun isAsciiWordChar(char: Char): Boolean =
    char in 'a'..'z' || char in 'A'..'Z' || char in '0'..'9'

// ---------------------------------------------------------------------------
// 纯文本导出（无障碍语义 / 单元测试辅助）
// ---------------------------------------------------------------------------

/** 行内 Markdown 转纯文本。 */
fun markdownInlineToPlainText(text: String): String =
    parseInlineMarkdown(text).joinToString(separator = "") { it.text }

/** Markdown 全文转纯文本，用于无障碍朗读与测试断言。 */
fun markdownToPlainText(markdown: String): String = markdownBlocksToPlainText(parseMarkdownBlocks(markdown))

/** 已解析的块列表转纯文本。 */
fun markdownBlocksToPlainText(blocks: List<MarkdownBlock>): String {
    val lines = mutableListOf<String>()
    blocks.forEach { block ->
        when (block) {
            is MarkdownBlock.Heading -> lines += markdownInlineToPlainText(block.text)
            is MarkdownBlock.Paragraph -> lines += markdownInlineToPlainText(block.text)
            is MarkdownBlock.ListBlock -> block.items.forEach { appendListPlainText(it, lines) }
            is MarkdownBlock.Quote -> block.lines.forEach { lines += markdownInlineToPlainText(it) }
            is MarkdownBlock.CodeBlock -> lines += block.code
            MarkdownBlock.Divider -> Unit
        }
    }
    return lines.filter { it.isNotBlank() }.joinToString(separator = "\n")
}

private fun appendListPlainText(item: MarkdownListItem, out: MutableList<String>) {
    val indent = "  ".repeat(item.level.coerceAtLeast(0))
    out += indent + listPlainMarker(item) + markdownInlineToPlainText(item.text)
    item.children.forEach { appendListPlainText(it, out) }
}

private fun listPlainMarker(item: MarkdownListItem): String = when (item.kind) {
    MarkdownListKind.Bullet -> "• "
    MarkdownListKind.Ordered -> "${item.order}. "
    MarkdownListKind.TaskChecked -> "☑ "
    MarkdownListKind.TaskUnchecked -> "☐ "
}

// ---------------------------------------------------------------------------
// Compose 渲染
// ---------------------------------------------------------------------------

/**
 * 将 Markdown 文本渲染为富文本，适用于更新说明、更新日志等场景。
 *
 * @param markdown Markdown 源文本。
 * @param modifier 外层 Modifier（底色、内边距、testTag 等由调用方决定）。
 * @param textColor 正文颜色，深色 / 浅色主题请传入对应的 onSurface 系列颜色。
 * @param baseTextStyle 基准字号与行高，标题、代码块会按比例缩放。
 */
@Composable
fun MarkdownText(
    markdown: String,
    modifier: Modifier = Modifier,
    textColor: Color = MaterialTheme.colorScheme.onSurface,
    baseTextStyle: TextStyle = MaterialTheme.typography.bodyMedium,
) {
    if (markdown.isBlank()) return

    val blocks = remember(markdown) { parseMarkdownBlocks(markdown) }
    val plainText = remember(blocks) { markdownBlocksToPlainText(blocks) }
    val linkColor = MaterialTheme.colorScheme.primary
    val quoteBarColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.75f)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .semantics {
                // 容器节点保留全文纯文本语义：既有 UI 测试按 testTag 定位该节点并断言文本，
                // 屏幕阅读器也可一次性朗读完整更新说明。
                if (plainText.isNotEmpty()) {
                    this[SemanticsProperties.Text] = listOf(AnnotatedString(plainText))
                }
            },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        blocks.forEachIndexed { index, block ->
            MarkdownBlockView(
                block = block,
                textColor = textColor,
                linkColor = linkColor,
                quoteBarColor = quoteBarColor,
                baseTextStyle = baseTextStyle,
                isFirst = index == 0,
            )
        }
    }
}

@Composable
private fun MarkdownBlockView(
    block: MarkdownBlock,
    textColor: Color,
    linkColor: Color,
    quoteBarColor: Color,
    baseTextStyle: TextStyle,
    isFirst: Boolean,
) {
    when (block) {
        is MarkdownBlock.Heading -> {
            val factor = when (block.level) {
                1 -> 1.45f
                2 -> 1.3f
                3 -> 1.16f
                else -> 1.06f
            }
            MarkdownInlineText(
                markdown = block.text,
                textColor = textColor,
                linkColor = linkColor,
                style = baseTextStyle.scaledBy(factor, weight = FontWeight.Bold),
                modifier = Modifier.padding(top = if (isFirst) 0.dp else 4.dp),
            )
        }

        is MarkdownBlock.Paragraph -> MarkdownInlineText(
            markdown = block.text,
            textColor = textColor,
            linkColor = linkColor,
            style = baseTextStyle,
        )

        is MarkdownBlock.ListBlock -> Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            block.items.forEach { item ->
                MarkdownListItemView(
                    item = item,
                    depth = 0,
                    textColor = textColor,
                    linkColor = linkColor,
                    baseTextStyle = baseTextStyle,
                )
            }
        }

        is MarkdownBlock.Quote -> Surface(
            shape = RoundedCornerShape(8.dp),
            color = textColor.copy(alpha = 0.06f),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier
                    .drawBehind {
                        drawRect(
                            color = quoteBarColor,
                            topLeft = Offset.Zero,
                            size = Size(3.dp.toPx(), size.height),
                        )
                    }
                    .padding(start = 12.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                block.lines.forEach { line ->
                    MarkdownInlineText(
                        markdown = line,
                        textColor = textColor.copy(alpha = 0.92f),
                        linkColor = linkColor,
                        style = baseTextStyle,
                    )
                }
            }
        }

        is MarkdownBlock.CodeBlock -> Surface(
            shape = RoundedCornerShape(8.dp),
            color = textColor.copy(alpha = 0.08f),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp)) {
                val language = block.language
                if (!language.isNullOrBlank()) {
                    Text(
                        text = language.uppercase(),
                        style = baseTextStyle.scaledBy(0.8f).copy(fontFamily = FontFamily.Monospace),
                        color = textColor.copy(alpha = 0.6f),
                        modifier = Modifier.padding(bottom = 4.dp),
                    )
                }
                Text(
                    text = block.code,
                    style = baseTextStyle.scaledBy(0.95f)
                        .copy(fontFamily = FontFamily.Monospace, letterSpacing = 0.sp),
                    color = textColor.copy(alpha = 0.95f),
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                )
            }
        }

        MarkdownBlock.Divider -> HorizontalDivider(
            thickness = 1.dp,
            color = textColor.copy(alpha = 0.18f),
            modifier = Modifier.padding(vertical = 2.dp),
        )
    }
}

@Composable
private fun MarkdownListItemView(
    item: MarkdownListItem,
    depth: Int,
    textColor: Color,
    linkColor: Color,
    baseTextStyle: TextStyle,
) {
    val markerColor = when (item.kind) {
        MarkdownListKind.TaskChecked -> MaterialTheme.colorScheme.primary
        MarkdownListKind.TaskUnchecked -> textColor.copy(alpha = 0.7f)
        else -> textColor.copy(alpha = 0.85f)
    }
    val markerWidth = if (item.kind == MarkdownListKind.Ordered) 22.dp else 16.dp

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = (depth * 14).dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
            Text(
                text = listMarkerText(item),
                style = baseTextStyle.copy(fontWeight = FontWeight.Bold),
                color = markerColor,
                modifier = Modifier
                    .widthIn(min = markerWidth)
                    .padding(end = 6.dp),
            )
            MarkdownInlineText(
                markdown = item.text,
                textColor = textColor,
                linkColor = linkColor,
                style = baseTextStyle,
                modifier = Modifier.weight(1f),
            )
        }
        item.children.forEach { child ->
            MarkdownListItemView(
                item = child,
                depth = depth + 1,
                textColor = textColor,
                linkColor = linkColor,
                baseTextStyle = baseTextStyle,
            )
        }
    }
}

private fun listMarkerText(item: MarkdownListItem): String = when (item.kind) {
    MarkdownListKind.Bullet -> "•"
    MarkdownListKind.Ordered -> "${item.order}."
    MarkdownListKind.TaskChecked -> "☑"
    MarkdownListKind.TaskUnchecked -> "☐"
}

@Composable
private fun MarkdownInlineText(
    markdown: String,
    textColor: Color,
    linkColor: Color,
    style: TextStyle,
    modifier: Modifier = Modifier,
) {
    val codeBackground = textColor.copy(alpha = 0.12f)
    val annotated = remember(markdown, linkColor, codeBackground) {
        buildInlineAnnotatedString(
            markdown = markdown,
            linkColor = linkColor,
            codeBackground = codeBackground,
        )
    }
    Text(
        text = annotated,
        style = style,
        color = textColor,
        modifier = modifier,
    )
}

private fun buildInlineAnnotatedString(
    markdown: String,
    linkColor: Color,
    codeBackground: Color,
): AnnotatedString = buildAnnotatedString {
    parseInlineMarkdown(markdown).forEach { span ->
        val isLink = span.linkUrl != null
        val decoration = when {
            span.strikethrough && isLink -> {
                TextDecoration.combine(listOf(TextDecoration.LineThrough, TextDecoration.Underline))
            }

            span.strikethrough -> TextDecoration.LineThrough
            isLink -> TextDecoration.Underline
            else -> null
        }
        val spanStyle = SpanStyle(
            color = if (isLink) linkColor else Color.Unspecified,
            fontWeight = if (span.bold) FontWeight.Bold else null,
            fontStyle = if (span.italic) FontStyle.Italic else null,
            fontFamily = if (span.code) FontFamily.Monospace else null,
            background = if (span.code) codeBackground else Color.Unspecified,
            textDecoration = decoration,
        )
        withStyle(spanStyle) { append(span.text) }
    }
}

/**
 * 按比例缩放基准字号与行高。基准样式未指定字号时回退到 14sp，
 * 未指定行高时同样交给 Compose 按字体默认值处理。
 */
private fun TextStyle.scaledBy(factor: Float, weight: FontWeight? = null): TextStyle {
    val scaledSize = if (fontSize != TextUnit.Unspecified) fontSize * factor else (14f * factor).sp
    val scaledLineHeight = if (lineHeight != TextUnit.Unspecified) lineHeight * factor else TextUnit.Unspecified
    return copy(
        fontSize = scaledSize,
        lineHeight = scaledLineHeight,
        fontWeight = weight ?: fontWeight,
    )
}
