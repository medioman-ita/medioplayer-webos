package com.medioplayer.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.storage.StorageManager
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Finestra principale: mostra l'interfaccia di MedioPlayer (la stessa della TV) in un WebView
 * e le offre le funzioni di sistema tramite l'oggetto JavaScript "MPAndroid".
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private val pool = Executors.newCachedThreadPool()
    private val http = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()
    private var pendingPlay: String? = null

    companion object {
        const val REQ_PLAY = 42
        const val REQ_PERM = 43
        val MEDIA = Regex(
            "\\.(mkv|mp4|m4v|mov|avi|webm|ts|m2ts|mts|mpg|mpeg|wmv|flv|3gp|vob|divx|xvid|ogv|mp3|aac|flac|wav|ogg|m4a|opus|wma|ac3|dts|alac|ape|aiff|mka|m3u|m3u8|pls|srt|vtt|ass|ssa|sub|jpg|jpeg|png|gif|bmp|webp)$",
            RegexOption.IGNORE_CASE
        )
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this)
        setContentView(web)
        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = true
            mediaPlaybackRequiresUserGesture = false
            useWideViewPort = false
            loadWithOverviewMode = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            textZoom = 100
        }
        web.setBackgroundColor(0xFF140306.toInt())
        web.webViewClient = WebViewClient()
        web.webChromeClient = WebChromeClient()
        web.addJavascriptInterface(Bridge(), "MPAndroid")
        web.loadUrl("file:///android_asset/www/index.html")
    }

    // Tasto Indietro: lo gestisce l'interfaccia; se è già nella home, l'app si chiude
    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        web.evaluateJavascript("(window.MP_back && window.MP_back()) ? 'yes' : 'no'") { r ->
            if (r == null || !r.contains("yes")) finish()
        }
    }

    override fun onPause() {
        super.onPause()
        // fa salvare all'interfaccia lo stato corrente
        web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null)
    }

    override fun onDestroy() {
        pool.shutdownNow()
        web.destroy()
        super.onDestroy()
    }

    private fun reply(id: String, result: JSONObject) {
        val js = "window.__mpCb(" + JSONObject.quote(id) + "," + result.toString() + ")"
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    private fun err(text: String) = JSONObject().put("returnValue", false).put("errorText", text)

    inner class Bridge {
        @JavascriptInterface
        fun call(id: String, method: String, params: String) {
            val p = try { JSONObject(params) } catch (e: Exception) { JSONObject() }
            if (method == "play") { runOnUiThread { startPlayer(id, p) }; return }
            pool.execute {
                val r = try {
                    when (method) {
                        "roots" -> roots()
                        "list" -> list(p.optString("path"))
                        "readText" -> JSONObject().put("returnValue", true).put("text", File(p.optString("path")).readText())
                        "http" -> httpCall(p)
                        "udp" -> udp(p)
                        else -> err("Comando non disponibile su Android: $method")
                    }
                } catch (e: Throwable) {
                    err(e.message ?: e.javaClass.simpleName)
                }
                reply(id, r)
            }
        }
    }

    /* ---------- memoria del telefono, scheda SD, chiavette USB ---------- */
    private fun hasStorageAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
        else Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED
    }

    private fun askStorageAccess() {
        runOnUiThread {
            if (Build.VERSION.SDK_INT >= 30) {
                try {
                    startActivity(Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:$packageName")))
                } catch (e: Exception) {
                    startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION))
                }
            } else if (Build.VERSION.SDK_INT >= 23) {
                requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE), REQ_PERM)
            }
        }
    }

    private fun roots(): JSONObject {
        if (!hasStorageAccess()) {
            askStorageAccess()
            return err("Per vedere i file serve il permesso di accesso. Concedilo nella schermata che si è aperta, poi torna qui e tocca Riprova.")
        }
        val out = JSONArray()
        val seen = HashSet<String>()
        fun add(name: String, f: File?) {
            if (f == null || !f.isDirectory || !seen.add(f.absolutePath)) return
            out.put(JSONObject().put("name", name).put("path", f.absolutePath))
        }
        val sm = getSystemService(Context.STORAGE_SERVICE) as StorageManager
        if (Build.VERSION.SDK_INT >= 30) {
            for (v in sm.storageVolumes) add(v.getDescription(this), v.directory)
        } else {
            add("Memoria interna", Environment.getExternalStorageDirectory())
        }
        // schede SD e chiavette USB montate in /storage
        File("/storage").listFiles()?.forEach { f ->
            if (f.name != "self" && f.name != "emulated" && f.canRead()) add("Archivio esterno " + f.name, f)
        }
        return JSONObject().put("returnValue", true).put("roots", out)
    }

    private fun list(path: String): JSONObject {
        val dir = File(path)
        val files = dir.listFiles() ?: return err("Cartella non leggibile: $path")
        val items = files.filter { !it.name.startsWith(".") && (it.isDirectory || MEDIA.containsMatchIn(it.name)) }
            .sortedWith(compareBy<File>({ !it.isDirectory }, { it.name.lowercase() }))
        val arr = JSONArray()
        for (f in items) {
            val o = JSONObject().put("name", f.name).put("path", f.absolutePath).put("dir", f.isDirectory)
            if (!f.isDirectory) o.put("size", f.length()).put("mtime", f.lastModified())
            arr.put(o)
        }
        return JSONObject().put("returnValue", true).put("items", arr)
    }

    /* ---------- rete ---------- */
    private fun httpCall(p: JSONObject): JSONObject {
        val method = p.optString("method", "").ifEmpty { if (p.has("body")) "POST" else "GET" }
        val b = Request.Builder().url(p.getString("url"))
        val headers = p.optJSONObject("headers")
        var ctype = "text/xml; charset=utf-8"
        headers?.keys()?.forEach { k ->
            val v = headers.optString(k)
            if (k.equals("Content-Type", true)) ctype = v
            if (!k.equals("Content-Length", true)) b.header(k, v)
        }
        val bodyStr = if (p.has("body") && !p.isNull("body")) p.optString("body") else null
        val body = bodyStr?.toRequestBody(ctype.toMediaTypeOrNull())
        b.method(method, if (method == "GET" || method == "HEAD") null else (body ?: ByteArray(0).toRequestBody(null)))
        val timeout = p.optLong("timeout", 15000)
        val client = http.newBuilder().callTimeout(timeout + 5000, TimeUnit.MILLISECONDS).build()
        client.newCall(b.build()).execute().use { resp ->
            return JSONObject().put("returnValue", true).put("status", resp.code).put("text", resp.body?.string() ?: "")
        }
    }

    private fun udp(p: JSONObject): JSONObject {
        val wifi = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        val lock = wifi.createMulticastLock("medioplayer")
        lock.setReferenceCounted(false)
        lock.acquire()
        val out = JSONArray()
        try {
            DatagramSocket().use { sock ->
                sock.broadcast = p.optBoolean("broadcast", false)
                val data = p.getString("message").toByteArray()
                val addr = InetAddress.getByName(p.getString("address"))
                val port = p.getInt("port")
                val repeat = p.optInt("repeat", 1)
                val until = System.currentTimeMillis() + p.optLong("timeMs", 2500)
                var sent = 0
                var nextSend = 0L
                val buf = ByteArray(8192)
                while (System.currentTimeMillis() < until) {
                    if (sent < repeat && System.currentTimeMillis() >= nextSend) {
                        try { sock.send(DatagramPacket(data, data.size, addr, port)) } catch (e: Exception) { }
                        sent++; nextSend = System.currentTimeMillis() + 500
                    }
                    sock.soTimeout = 200
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        sock.receive(pkt)
                        out.put(JSONObject().put("text", String(pkt.data, 0, pkt.length)).put("address", pkt.address.hostAddress))
                    } catch (e: SocketTimeoutException) { }
                }
            }
        } finally {
            lock.release()
        }
        return JSONObject().put("returnValue", true).put("responses", out)
    }

    /* ---------- lettore libVLC ---------- */
    private fun startPlayer(id: String, p: JSONObject) {
        pendingPlay = id
        val i = Intent(this, PlayerActivity::class.java)
        i.putExtra(PlayerActivity.EXTRA_ITEMS, p.optJSONArray("items")?.toString() ?: "[]")
        i.putExtra(PlayerActivity.EXTRA_INDEX, p.optInt("index", 0))
        i.putExtra(PlayerActivity.EXTRA_LOOP, p.optInt("loop", 0))
        startActivityForResult(i, REQ_PLAY)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_PLAY) {
            val id = pendingPlay ?: return
            pendingPlay = null
            val positions = try { JSONArray(data?.getStringExtra(PlayerActivity.EXTRA_POSITIONS) ?: "[]") } catch (e: Exception) { JSONArray() }
            reply(id, JSONObject().put("returnValue", true).put("positions", positions))
        }
    }
}
