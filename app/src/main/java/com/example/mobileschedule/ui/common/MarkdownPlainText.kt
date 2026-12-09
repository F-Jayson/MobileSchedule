package com.example.mobileschedule.ui.common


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

internal fun appendListPlainText(item: MarkdownListItem, out: MutableList<String>) {
    val indent = "  ".repeat(item.level.coerceAtLeast(0))
    out += indent + listPlainMarker(item) + markdownInlineToPlainText(item.text)
    item.children.forEach { appendListPlainText(it, out) }
}

internal fun listPlainMarker(item: MarkdownListItem): String = when (item.kind) {
    MarkdownListKind.Bullet -> "• "
    MarkdownListKind.Ordered -> "${item.order}. "
    MarkdownListKind.TaskChecked -> "☑ "
    MarkdownListKind.TaskUnchecked -> "☐ "
}

// ---------------------------------------------------------------------------
// Compose 渲染
// ---------------------------------------------------------------------------
