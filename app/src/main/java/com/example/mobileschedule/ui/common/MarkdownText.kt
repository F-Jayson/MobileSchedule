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
internal fun MarkdownBlockView(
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
internal fun MarkdownListItemView(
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

internal fun listMarkerText(item: MarkdownListItem): String = when (item.kind) {
    MarkdownListKind.Bullet -> "•"
    MarkdownListKind.Ordered -> "${item.order}."
    MarkdownListKind.TaskChecked -> "☑"
    MarkdownListKind.TaskUnchecked -> "☐"
}

@Composable
internal fun MarkdownInlineText(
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

internal fun buildInlineAnnotatedString(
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
internal fun TextStyle.scaledBy(factor: Float, weight: FontWeight? = null): TextStyle {
    val scaledSize = if (fontSize != TextUnit.Unspecified) fontSize * factor else (14f * factor).sp
    val scaledLineHeight = if (lineHeight != TextUnit.Unspecified) lineHeight * factor else TextUnit.Unspecified
    return copy(
        fontSize = scaledSize,
        lineHeight = scaledLineHeight,
        fontWeight = weight ?: fontWeight,
    )
}
