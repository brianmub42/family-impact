package zw.org.familyimpact.cmis

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout

class MainActivity : AppCompatActivity() {

    companion object {
        private const val DEFAULT_SERVER_URL = "http://212.90.121.97:3042"
        private const val PREFS_NAME = "fi_cmis_prefs"
        private const val KEY_SERVER_URL = "server_url"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var swipeRefresh: SwipeRefreshLayout
    private lateinit var webView: WebView
    private lateinit var loadingPill: LinearLayout
    private lateinit var errorContainer: LinearLayout
    private lateinit var errorSubText: TextView
    private lateinit var errorDetailText: TextView
    private lateinit var btnRetry: TextView
    private lateinit var btnErrorSettings: TextView
    private lateinit var btnSettingsFab: TextView

    private var currentServerUrl: String = DEFAULT_SERVER_URL
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pageHadMainFrameError: Boolean = false

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback
        fileUploadCallback = null
        if (callback == null) return@registerForActivityResult

        val results = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(results)
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        rootContainer = findViewById(R.id.rootContainer)
        swipeRefresh = findViewById(R.id.swipeRefresh)
        webView = findViewById(R.id.webView)
        loadingPill = findViewById(R.id.loadingPill)
        errorContainer = findViewById(R.id.errorContainer)
        errorSubText = findViewById(R.id.errorSubText)
        errorDetailText = findViewById(R.id.errorDetailText)
        btnRetry = findViewById(R.id.btnRetry)
        btnErrorSettings = findViewById(R.id.btnErrorSettings)
        btnSettingsFab = findViewById(R.id.btnSettingsFab)

        // Apply system bar insets cleanly on Android 15/16+ devices
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        currentServerUrl = loadSavedServerUrl()

        swipeRefresh.setColorSchemeResources(R.color.blue_600)
        swipeRefresh.setOnRefreshListener {
            pageHadMainFrameError = false
            webView.reload()
        }
        swipeRefresh.setOnChildScrollUpCallback { _, _ ->
            webView.scrollY > 0
        }

        btnRetry.setOnClickListener {
            loadServerUrl(currentServerUrl)
        }
        btnErrorSettings.setOnClickListener {
            showServerSettingsDialog()
        }
        btnSettingsFab.setOnClickListener {
            showServerSettingsDialog()
        }

        setupWebView()
        setupBackNavigation()

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            loadServerUrl(currentServerUrl)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.allowFileAccess = true
        settings.allowContentAccess = true
        settings.loadWithOverviewMode = true
        settings.useWideViewPort = true
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.javaScriptCanOpenWindowsAutomatically = true
        settings.setSupportMultipleWindows(false)
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        settings.cacheMode = WebSettings.LOAD_DEFAULT

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val scheme = uri.scheme?.lowercase() ?: return false
                if (scheme == "http" || scheme == "https") {
                    return false
                }
                return try {
                    startActivity(Intent(Intent.ACTION_VIEW, uri))
                    true
                } catch (_: Exception) {
                    true
                }
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                pageHadMainFrameError = false
                loadingPill.visibility = View.VISIBLE
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                loadingPill.visibility = View.GONE
                swipeRefresh.isRefreshing = false
                CookieManager.getInstance().flush()
                if (!pageHadMainFrameError) {
                    errorContainer.visibility = View.GONE
                    swipeRefresh.visibility = View.VISIBLE
                }
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    val desc = error?.description?.toString()?.takeIf { it.isNotBlank() }
                        ?: "Network unreachable"
                    showErrorState(desc)
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?
            ) {
                super.onReceivedHttpError(view, request, errorResponse)
                val status = errorResponse?.statusCode ?: 0
                if (request?.isForMainFrame == true && status >= 500) {
                    showErrorState("Server returned HTTP $status")
                }
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                showErrorState("WebView renderer restarted. Tap Retry Connection.")
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                return try {
                    val intent = fileChooserParams?.createIntent()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    fileUploadCallback?.onReceiveValue(null)
                    fileUploadCallback = null
                    false
                }
            }
        }

        webView.setDownloadListener { url, _, _, _, _ ->
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
            } catch (_: Exception) {
                Toast.makeText(this, "Unable to open download link", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (errorContainer.visibility != View.VISIBLE && webView.canGoBack()) {
                    webView.goBack()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
    }

    private fun loadServerUrl(url: String) {
        pageHadMainFrameError = false
        errorContainer.visibility = View.GONE
        swipeRefresh.visibility = View.VISIBLE
        loadingPill.visibility = View.VISIBLE
        webView.loadUrl(url)
    }

    private fun showErrorState(detail: String) {
        pageHadMainFrameError = true
        loadingPill.visibility = View.GONE
        swipeRefresh.isRefreshing = false
        swipeRefresh.visibility = View.GONE
        errorSubText.text =
            "Could not connect to $currentServerUrl. Check your mobile data or Wi-Fi connection and try again."
        errorDetailText.text = detail
        errorContainer.visibility = View.VISIBLE
    }

    private fun loadSavedServerUrl(): String {
        val prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        val saved = prefs.getString(KEY_SERVER_URL, null)?.trim()
        return if (!saved.isNullOrEmpty() && saved.startsWith("http", ignoreCase = true)) {
            saved
        } else {
            DEFAULT_SERVER_URL
        }
    }

    private fun saveServerUrl(url: String) {
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER_URL, url)
            .apply()
    }

    private fun showServerSettingsDialog() {
        val input = EditText(this).apply {
            setText(currentServerUrl)
            hint = DEFAULT_SERVER_URL
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine(true)
            setPadding(40, 28, 40, 28)
        }

        val container = FrameLayout(this).apply {
            setPadding(24, 12, 24, 0)
            addView(input)
        }

        AlertDialog.Builder(this)
            .setTitle("FI-CMIS Server Connection")
            .setMessage("Point this field device to your Family Impact server address.")
            .setView(container)
            .setPositiveButton("Connect") { _, _ ->
                var cleaned = input.text.toString().trim().trimEnd('/')
                if (cleaned.isEmpty()) cleaned = DEFAULT_SERVER_URL
                if (!cleaned.startsWith("http://", ignoreCase = true) &&
                    !cleaned.startsWith("https://", ignoreCase = true)
                ) {
                    cleaned = "http://$cleaned"
                }
                currentServerUrl = cleaned
                saveServerUrl(cleaned)
                loadServerUrl(cleaned)
            }
            .setNeutralButton("Reset Default") { _, _ ->
                currentServerUrl = DEFAULT_SERVER_URL
                saveServerUrl(DEFAULT_SERVER_URL)
                loadServerUrl(DEFAULT_SERVER_URL)
            }
            .setNegativeButton("Cancel", null)
            .show()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        fileUploadCallback?.onReceiveValue(null)
        fileUploadCallback = null
        webView.destroy()
        super.onDestroy()
    }
}
