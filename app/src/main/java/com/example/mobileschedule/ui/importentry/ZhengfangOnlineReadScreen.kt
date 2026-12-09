package com.example.mobileschedule.ui.importentry

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.net.http.SslError
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.mobileschedule.R
import com.example.mobileschedule.data.importer.ParsedZhengfangSchedule
import com.example.mobileschedule.data.importer.ZhengfangOnlineRead
import com.example.mobileschedule.data.importer.ZhengfangParseErrorCode
import com.example.mobileschedule.data.importer.ZhengfangParseException
import com.example.mobileschedule.data.importer.ZhengfangSourceTerm
import com.example.mobileschedule.data.preferences.AppPreferencesStore
import com.example.mobileschedule.ui.common.AppPageTopBar
import java.net.URI
import kotlinx.coroutines.delay

private sealed interface OnlineReadState {
    data object Idle : OnlineReadState
    data object Reading : OnlineReadState
    data object Canceled : OnlineReadState
    data class Failed(val message: String) : OnlineReadState
    data class Ready(val selected: ZhengfangSourceTerm, val parsed: ParsedZhengfangSchedule) : OnlineReadState
}

@Composable
fun ZhengfangOnlineReadRoute(
    targetSemesterId: Long,
    onExit: () -> Unit,
    onOpenSchedule: () -> Unit,
    viewModel: OnlineImportPreviewViewModel = hiltViewModel(),
) {
    val previewState by viewModel.state.collectAsStateWithLifecycle()
    val semesterNames by viewModel.semesterNames.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val quickImport = remember { AppPreferencesStore(context).isQuickImportEnabled() }
    ZhengfangOnlineReadScreen(targetSemesterId, onExit,
        previewState = previewState,
        targetSemesterName = semesterNames[targetSemesterId],
        quickImport = quickImport,
        onPreparePreview = { viewModel.show(it, quickImport) },
        onInvalidatePreview = viewModel::invalidate,
        onConfirmPreview = viewModel::confirm,
        onOpenSchedule = onOpenSchedule)
}

/** The user enters credentials only in the school WebView; parsed data goes through the import session. */
@SuppressLint("SetJavaScriptEnabled")
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ZhengfangOnlineReadScreen(
    targetSemesterId: Long,
    onExit: () -> Unit,
    initialUrl: String = ZhengfangOnlineRead.LOGIN_URL,
    previewState: OnlineImportPreviewState,
    onPreparePreview: (ParsedZhengfangSchedule) -> Unit,
    onInvalidatePreview: () -> Unit,
    onConfirmPreview: () -> Unit = {},
    onOpenSchedule: () -> Unit = {},
    quickImport: Boolean = false,
    targetSemesterName: String? = null,
) {
    val context = LocalContext.current
    val currentTerm = remember { ZhengfangOnlineRead.currentTerm() }
    var yearText by remember { mutableStateOf(currentTerm.yearStart.toString()) }
    var termNumber by remember { mutableIntStateOf(currentTerm.term) }
    var termEditedByUser by remember { mutableStateOf(false) }
    var termSourceNote by remember { mutableStateOf<String?>(null) }
    var controlsExpanded by remember { mutableStateOf(true) }
    var pageUrl by remember { mutableStateOf("") }
    var pageLoading by remember { mutableStateOf(true) }
    var readState by remember { mutableStateOf<OnlineReadState>(OnlineReadState.Idle) }
    var generation by remember { mutableIntStateOf(0) }
    var pendingTerm by remember { mutableStateOf<ZhengfangSourceTerm?>(null) }
    var showingPreview by remember {
        mutableStateOf(previewState is OnlineImportPreviewState.Saving ||
            previewState is OnlineImportPreviewState.Saved ||
            quickImport && previewState != OnlineImportPreviewState.Idle)
    }
    var previewRead by remember { mutableStateOf<OnlineReadState.Ready?>(null) }
    var leaving by remember { mutableStateOf(false) }
    val selected = ZhengfangOnlineRead.selectTerm(yearText, termNumber)
    val reading = readState == OnlineReadState.Reading

    val webView = remember(context) {
        object : WebView(context) {
            override fun requestRectangleOnScreen(rect: android.graphics.Rect?, immediate: Boolean): Boolean {
                // Prevent requestRectangleOnScreen calls from propagating to Compose / WindowManager
                // during typing. WebKit handles DOM viewport scrolling internally; native propagation
                // causes window jittering and erratic viewport bouncing on every keystroke.
                return false
            }
        }.apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
            webChromeClient = object : WebChromeClient() {}
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                    navigate(view, request.url.toString(), request.isForMainFrame)

                override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean = navigate(view, url, true)

                private fun navigate(view: WebView, url: String, mainFrame: Boolean): Boolean {
                    val secureUrl = SchoolLoginNavigation.httpsUrl(url) ?: return true
                    if (secureUrl == url) return false
                    if (mainFrame) view.loadUrl(secureUrl)
                    return true
                }

                override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                    pageLoading = true
                    pageUrl = url
                    if (readState is OnlineReadState.Ready) readState = OnlineReadState.Idle
                }

                override fun onPageFinished(view: WebView, url: String) {
                    pageLoading = false
                    pageUrl = url
                    if (readState != OnlineReadState.Reading) {
                        // 教务系统页面上的学年/学期下拉框是权威值：用户没有手动改过时以页面为准。
                        if (!termEditedByUser) {
                            view.evaluateJavascript(ZhengfangOnlineRead.READ_PAGE_TERM_SCRIPT) { result ->
                                val pageTerm = ZhengfangOnlineRead.parsePageTerm(result) ?: return@evaluateJavascript
                                if (pageTerm.yearStart.toString() != yearText || pageTerm.term != termNumber) {
                                    onInvalidatePreview()
                                    readState = OnlineReadState.Idle
                                    previewRead = null
                                    yearText = pageTerm.yearStart.toString()
                                    termNumber = pageTerm.term
                                }
                                termSourceNote = "已按教务系统页面同步：${pageTerm.sourceLabel}"
                            }
                        }
                        return
                    }
                    if (!ZhengfangOnlineRead.isScheduleEndpoint(url)) {
                        readState = OnlineReadState.Failed(
                            if (isLoginPage(url)) "学校要求重新登录，请在页面完成认证后再读取。"
                            else "课表请求跳转到其他页面，请检查登录状态后重试。")
                        return
                    }
                    val requestedAt = generation
                    view.evaluateJavascript(
                        "(function(){return document.body ? document.body.innerText : null})()",
                    ) { result ->
                        if (requestedAt != generation || readState != OnlineReadState.Reading) return@evaluateJavascript
                        val body = ZhengfangOnlineRead.decodeWebViewText(result)
                        val requestedTerm = pendingTerm
                        readState = if (body == null || requestedTerm == null) OnlineReadState.Failed("课表响应为空或无法读取，请重试。")
                        else try {
                            val parsed = ZhengfangOnlineRead.parse(body, targetSemesterId, requestedTerm)
                            val ready = OnlineReadState.Ready(requestedTerm, parsed)
                            previewRead = ready
                            onPreparePreview(parsed)
                            showingPreview = true
                            ready
                        } catch (error: ZhengfangParseException) {
                            OnlineReadState.Failed(parseErrorMessage(error.diagnostic.code))
                        } catch (_: IllegalArgumentException) {
                            OnlineReadState.Failed("课表响应无法识别，请返回学校页面后重试。")
                        }
                    }
                }

                override fun onReceivedError(view: WebView, request: WebResourceRequest,
                    error: WebResourceError) {
                    if (request.isForMainFrame) {
                        pageLoading = false
                        readState = OnlineReadState.Failed("学校页面加载失败，请检查网络后重试。")
                    }
                }

                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest,
                    errorResponse: WebResourceResponse) {
                    if (request.isForMainFrame && errorResponse.statusCode >= 400) {
                        pageLoading = false
                        readState = OnlineReadState.Failed("学校页面返回 HTTP ${errorResponse.statusCode}，请稍后重试。")
                    }
                }

                override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
                    handler.cancel()
                    pageLoading = false
                    readState = OnlineReadState.Failed("学校页面证书校验失败，已停止连接。")
                }
            }
            loadUrl(initialUrl)
        }
    }
    DisposableEffect(webView) {
        onDispose {
            generation++
            clearTemporarySchoolSession(webView)
            webView.destroy()
        }
    }
    LaunchedEffect(readState, generation) {
        if (readState == OnlineReadState.Reading) {
            delay(45_000)
            if (readState == OnlineReadState.Reading) {
                generation++
                webView.stopLoading()
                readState = OnlineReadState.Failed("课表读取超时，请检查网络或重新登录后重试。")
            }
        }
    }

    fun cancelRead() {
        generation++
        webView.stopLoading()
        onInvalidatePreview()
        readState = OnlineReadState.Canceled
    }
    fun exit() {
        if (leaving || previewState is OnlineImportPreviewState.Saving) return
        leaving = true
        generation++
        onInvalidatePreview()
        readState = OnlineReadState.Idle
        pendingTerm = null
        showingPreview = false
        previewRead = null
        clearTemporarySchoolSession(webView)
        onExit()
    }
    fun finishToSchedule() {
        if (leaving || previewState is OnlineImportPreviewState.Saving) return
        leaving = true
        generation++
        onInvalidatePreview()
        readState = OnlineReadState.Idle
        pendingTerm = null
        showingPreview = false
        previewRead = null
        clearTemporarySchoolSession(webView)
        onOpenSchedule()
    }
    fun verifyCurrentRead(matchedCount: Int) {
        val current = previewRead ?: return
        if (!showingPreview) return
        if (ZhengfangOnlineRead.selectTerm(yearText, termNumber) != current.selected) return
        val verified = ZhengfangOnlineRead.withUserConfirmedFullCoverage(current.parsed, matchedCount)
            ?: return
        onPreparePreview(verified)
    }
    fun closePreview() {
        if (previewState is OnlineImportPreviewState.Saving) return
        onInvalidatePreview()
        showingPreview = false
        previewRead = null
        readState = OnlineReadState.Idle
    }
    LaunchedEffect(previewState, showingPreview) {
        val saved = previewState as? OnlineImportPreviewState.Saved
        if (quickImport && showingPreview && saved != null && saved.activationError == null) finishToSchedule()
    }
    BackHandler {
        when {
            showingPreview && previewState is OnlineImportPreviewState.Saving -> Unit
            showingPreview && previewState is OnlineImportPreviewState.Saved -> finishToSchedule()
            showingPreview -> closePreview()
            reading -> cancelRead()
            webView.canGoBack() -> webView.goBack()
            else -> exit()
        }
    }

    if (showingPreview) {
        if (quickImport && (previewState is OnlineImportPreviewState.Loading ||
                previewState is OnlineImportPreviewState.Saving ||
                previewState is OnlineImportPreviewState.Saved && previewState.activationError == null)) {
            Column(Modifier.fillMaxSize().testTag("quick_import_progress"),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = androidx.compose.ui.Alignment.CenterHorizontally) {
                CircularProgressIndicator()
                Text("正在导入课表…", Modifier.padding(top = 16.dp))
            }
            return
        }
        OnlineImportPreviewScreen(
            state = previewState,
            onBack = ::closePreview,
            onReadAgain = ::closePreview,
            onConfirm = onConfirmPreview,
            onOpenSchedule = ::finishToSchedule,
            onConfirmFullCoverage = ::verifyCurrentRead,
            targetSemesterName = targetSemesterName,
        )
        return
    }

    Scaffold(modifier = Modifier.fillMaxSize().testTag("online_read_page"),
        contentWindowInsets = WindowInsets(0),
        topBar = {
            AppPageTopBar(
                title = {
                    Column {
                        Text("福建师大课表读取", fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium)
                        Text(
                            if (pageUrl.isSchoolHost()) "已连接教务系统 · 登录后点“解析课表”"
                            else "请在下方学校网页安全登录",
                            style = MaterialTheme.typography.labelSmall,
                            color = if (pageUrl.isSchoolHost()) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                navigationIcon = {
                    TextButton(onClick = ::exit, modifier = Modifier.testTag("online_back")) {
                        Text("退出")
                    }
                },
                actions = {
                    IconButton(
                        onClick = { webView.reload() },
                        modifier = Modifier.testTag("online_refresh"),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_refresh),
                            contentDescription = "刷新教务页面",
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    TextButton(
                        onClick = { controlsExpanded = !controlsExpanded },
                        modifier = Modifier.testTag("online_toggle_controls"),
                    ) {
                        Text(if (controlsExpanded) "收起" else "选学期", style = MaterialTheme.typography.labelMedium)
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            if (pageLoading) {
                LinearProgressIndicator(modifier = Modifier.fillMaxWidth().height(2.dp))
            }

            AnimatedVisibility(visible = controlsExpanded) {
                Surface(
                    color = MaterialTheme.colorScheme.surfaceContainerLow,
                    border = BorderStroke(0.8.dp, MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Column(
                        Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (quickImport) {
                            Text(
                                "快速导入：已自动预选当前学年与学期，解析完成后自动保存。",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.testTag("quick_import_hint"),
                            )
                        }
                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            OutlinedTextField(
                                value = yearText,
                                onValueChange = {
                                    if (it != yearText) {
                                        onInvalidatePreview()
                                        readState = OnlineReadState.Idle
                                        previewRead = null
                                    }
                                    termEditedByUser = true
                                    termSourceNote = null
                                    yearText = it.filter(Char::isDigit).take(4)
                                },
                                label = { Text("学年起始年") },
                                singleLine = true,
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f).testTag("online_year"),
                            )
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(2.dp),
                            ) {
                                listOf(1, 2).forEach { number ->
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        RadioButton(
                                            selected = termNumber == number,
                                            onClick = {
                                                if (termNumber != number) {
                                                    onInvalidatePreview()
                                                    readState = OnlineReadState.Idle
                                                    previewRead = null
                                                    termNumber = number
                                                }
                                                termEditedByUser = true
                                                termSourceNote = null
                                            },
                                            modifier = Modifier.testTag("online_term_$number"),
                                        )
                                        Text("第${number}学期", style = MaterialTheme.typography.labelMedium)
                                    }
                                }
                            }
                        }

                        Text(
                            termSourceNote
                                ?: "已按当前日期推断为 ${currentTerm.sourceLabel}，登录后会自动对齐教务系统页面的学年与学期；如不一致可在上方修改。",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.testTag("online_term_hint"),
                        )

                        Row(
                            Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Button(
                                onClick = {
                                    val sourceTerm = selected ?: return@Button
                                    generation++
                                    onInvalidatePreview()
                                    previewRead = null
                                    pendingTerm = sourceTerm
                                    readState = OnlineReadState.Reading
                                    webView.postUrl(
                                        ZhengfangOnlineRead.SCHEDULE_URL,
                                        ZhengfangOnlineRead.postBody(sourceTerm).toByteArray(Charsets.UTF_8),
                                    )
                                },
                                enabled = selected != null && pageUrl.isSchoolHost() && !pageLoading && !reading,
                                shape = RoundedCornerShape(12.dp),
                                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                                modifier = Modifier.weight(1f).testTag("online_read_button"),
                            ) {
                                Text(if (reading) "解析中…" else "解析课表", fontWeight = FontWeight.SemiBold)
                            }
                            if (reading) {
                                TextButton(
                                    onClick = ::cancelRead,
                                    modifier = Modifier.testTag("online_cancel"),
                                ) {
                                    Text("取消")
                                }
                            }
                        }

                        when (val state = readState) {
                            OnlineReadState.Idle -> Text(
                                "账号、密码与验证码仅输入在下方学校官方网页，本地不保存登录凭据。",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            OnlineReadState.Reading -> Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                                Text("正在读取并解析课表…", style = MaterialTheme.typography.labelSmall)
                            }
                            OnlineReadState.Canceled -> Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text("已取消读取，本地课表未改变。", style = MaterialTheme.typography.labelSmall)
                                TextButton(onClick = ::exit, modifier = Modifier.testTag("online_return_schedule")) {
                                    Text("返回本地课表")
                                }
                            }
                            is OnlineReadState.Failed -> Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    state.message,
                                    color = MaterialTheme.colorScheme.error,
                                    style = MaterialTheme.typography.labelSmall,
                                    modifier = Modifier.testTag("online_read_error"),
                                )
                                TextButton(onClick = ::exit, modifier = Modifier.testTag("online_return_schedule")) {
                                    Text("返回本地课表")
                                }
                            }
                            is OnlineReadState.Ready -> Text(
                                "${state.parsed.request.sourceTermLabel ?: state.selected.sourceLabel}：读取 ${state.parsed.request.sourceObservedCount ?: 0} 条，" +
                                    "解析 ${state.parsed.parsedRowCount} 条，错误 ${state.parsed.diagnostics.size} 条。",
                                style = MaterialTheme.typography.labelSmall,
                                modifier = Modifier.testTag("online_read_result"),
                            )
                        }
                    }
                }
            }

            AndroidView(factory = { webView }, modifier = Modifier.fillMaxWidth().weight(1f))
        }
    }
}

private fun clearTemporarySchoolSession(webView: WebView) {
    webView.stopLoading()
    webView.clearFormData()
    webView.clearHistory()
    webView.clearCache(true)
    WebStorage.getInstance().deleteAllData()
    CookieManager.getInstance().removeAllCookies { CookieManager.getInstance().flush() }
}

private fun String.isSchoolHost(): Boolean = try {
    val uri = URI(this)
    uri.scheme.equals("https", ignoreCase = true) &&
        uri.host.equals("jwglxt.fjnu.edu.cn", ignoreCase = true)
} catch (_: IllegalArgumentException) {
    false
}

private fun isLoginPage(url: String): Boolean = try {
    URI(url).path.endsWith("/login_slogin.html")
} catch (_: IllegalArgumentException) {
    false
}

private fun parseErrorMessage(code: ZhengfangParseErrorCode): String = when (code) {
    ZhengfangParseErrorCode.LOGIN_REQUIRED -> "登录已失效，请在学校页面重新登录。"
    ZhengfangParseErrorCode.EMPTY_SCHEDULE -> "学校返回零条课程安排；不会覆盖本地课表。"
    ZhengfangParseErrorCode.UNSUPPORTED_EXTRA_COURSES -> "响应含有尚未支持的额外课程，已停止读取以避免漏课。"
    ZhengfangParseErrorCode.SOURCE_TERM_MISMATCH -> "学校返回的来源学期与所选学期不符，请重新选择后读取。"
    ZhengfangParseErrorCode.NON_SCHEDULE_RESPONSE -> "返回的不是已识别的课表，请检查登录与来源学期。"
    else -> "课表响应解析失败：$code。请检查来源页面后重试。"
}
