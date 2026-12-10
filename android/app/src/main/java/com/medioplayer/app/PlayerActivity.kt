package com.medioplayer.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import org.videolan.libvlc.LibVLC
import org.videolan.libvlc.Media
import org.videolan.libvlc.MediaPlayer
import org.videolan.libvlc.interfaces.IMedia
import org.videolan.libvlc.util.VLCVideoLayout

/**
 * Lettore di MedioPlayer basato su libVLC: legge gli stessi formati di VLC per Android.
 * Riceve dall'interfaccia la coda (titolo, indirizzo, punto da cui riprendere, sottotitoli)
 * e alla chiusura restituisce la posizione raggiunta in ogni elemento.
 */
class PlayerActivity : Activity() {

    companion object {
        const val EXTRA_ITEMS = "items"
        const val EXTRA_INDEX = "index"
        const val EXTRA_LOOP = "loop"
        const val EXTRA_POSITIONS = "positions"
        private const val RED = 0xFFDC001E.toInt()
        private const val YELLOW = 0xFFFFD400.toInt()
    }

    private data class Item(val url: String, val title: String, val resume: Long, val subs: List<String>)

    private lateinit var libVLC: LibVLC
    private lateinit var player: MediaPlayer
    private lateinit var videoLayout: VLCVideoLayout
    private lateinit var overlay: LinearLayout
    private lateinit var topBar: LinearLayout
    private lateinit var titleView: TextView
    private lateinit var curView: TextView
    private lateinit var durView: TextView
    private lateinit var seek: SeekBar
    private lateinit var playBtn: Button

    private val items = ArrayList<Item>()
    private var index = 0
    private var loop = 0
    private var resumeDone = false
    private var subsAdded = false
    private var userSeeking = false
    private var scaleIndex = 0
    private val positions = LinkedHashMap<String, JSONObject>()
    private val ui = Handler(Looper.getMainLooper())

    private val scales by lazy {
        listOf(
            "Adatta allo schermo" to MediaPlayer.ScaleType.SURFACE_BEST_FIT,
            "Riempi lo schermo" to MediaPlayer.ScaleType.SURFACE_FIT_SCREEN,
            "Stira" to MediaPlayer.ScaleType.SURFACE_FILL,
            "16:9" to MediaPlayer.ScaleType.SURFACE_16_9,
            "4:3" to MediaPlayer.ScaleType.SURFACE_4_3,
            "Originale" to MediaPlayer.ScaleType.SURFACE_ORIGINAL
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        readIntent(intent)
        if (items.isEmpty()) { finish(); return }

        libVLC = LibVLC(this, arrayListOf("--network-caching=2000", "--sub-autodetect-file", "--http-reconnect", "--audio-time-stretch"))
        player = MediaPlayer(libVLC)
        buildUi()
        player.attachViews(videoLayout, null, true, false)
        player.setEventListener { ev ->
            when (ev.type) {
                MediaPlayer.Event.Playing -> { onPlaying(); playBtn.text = "❚❚" }
                MediaPlayer.Event.Paused -> { playBtn.text = "▶"; showControls(true) }
                MediaPlayer.Event.EndReached -> onEnded()
                MediaPlayer.Event.EncounteredError -> { titleView.text = items[index].title + "  —  impossibile riprodurre"; showControls(true) }
            }
        }
        playCurrent()
        ui.post(ticker)
    }

    private fun readIntent(i: Intent) {
        val json = i.getStringExtra(EXTRA_ITEMS)
        if (json != null) {
            val arr = JSONArray(json)
            for (n in 0 until arr.length()) {
                val o = arr.getJSONObject(n)
                val subs = ArrayList<String>()
                o.optJSONArray("subs")?.let { s -> for (k in 0 until s.length()) subs.add(s.getString(k)) }
                items.add(Item(o.getString("url"), o.optString("title", "Video"), (o.optDouble("resume", 0.0) * 1000).toLong(), subs))
            }
            index = i.getIntExtra(EXTRA_INDEX, 0).coerceIn(0, maxOf(0, items.size - 1))
            loop = i.getIntExtra(EXTRA_LOOP, 0)
        } else if (i.data != null) {
            // aperto da un'altra app ("Apri con MedioPlayer")
            val u = i.data.toString()
            items.add(Item(u, Uri.decode(u.substringAfterLast('/').substringBefore('?')), 0, emptyList()))
        }
    }

    /* ---------- interfaccia ---------- */
    private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun textButton(label: String, big: Boolean = false, onClick: () -> Unit): Button {
        val b = Button(this)
        b.text = label
        b.setTextColor(if (big) Color.BLACK else Color.WHITE)
        b.textSize = if (big) 26f else 15f
        b.isAllCaps = false
        val bg = GradientDrawable()
        bg.cornerRadius = dp(if (big) 40 else 8).toFloat()
        bg.setColor(if (big) YELLOW else 0x66000000)
        b.background = bg
        b.setPadding(dp(14), dp(6), dp(14), dp(6))
        b.minWidth = 0; b.minimumWidth = 0
        b.setOnClickListener { onClick(); showControls() }
        return b
    }

    private fun buildUi() {
        val root = FrameLayout(this)
        root.setBackgroundColor(Color.BLACK)
        videoLayout = VLCVideoLayout(this)
        root.addView(videoLayout, FrameLayout.LayoutParams(-1, -1))

        // gesti: tocco = mostra/nasconde i comandi, doppio tocco a sinistra/destra = -10/+10 s
        val gestures = GestureDetector(this, object : GestureDetector.SimpleOnGestureListener() {
            override fun onSingleTapConfirmed(e: MotionEvent): Boolean { if (overlay.visibility == View.VISIBLE) hideControls() else showControls(); return true }
            override fun onDoubleTap(e: MotionEvent): Boolean { seekBy(if (e.x < root.width / 2) -10000 else 10000); return true }
        })
        val touch = View(this)
        touch.setOnTouchListener { _, ev -> gestures.onTouchEvent(ev); true }
        root.addView(touch, FrameLayout.LayoutParams(-1, -1))

        overlay = LinearLayout(this)
        overlay.orientation = LinearLayout.VERTICAL

        topBar = LinearLayout(this)
        topBar.orientation = LinearLayout.HORIZONTAL
        topBar.gravity = Gravity.CENTER_VERTICAL
        topBar.setPadding(dp(10), dp(8), dp(10), dp(8))
        topBar.setBackgroundColor(0xAA000000.toInt())
        topBar.addView(textButton("←") { finishWithResult() })
        titleView = TextView(this)
        titleView.setTextColor(YELLOW); titleView.textSize = 17f; titleView.maxLines = 1
        titleView.setPadding(dp(12), 0, dp(12), 0)
        topBar.addView(titleView, LinearLayout.LayoutParams(0, -2, 1f))
        topBar.addView(textButton("Audio") { audioMenu() })
        topBar.addView(spacer())
        topBar.addView(textButton("Sottotitoli") { subsMenu() })
        topBar.addView(spacer())
        topBar.addView(textButton("Formato") { scaleMenu() })
        topBar.addView(spacer())
        topBar.addView(textButton("Velocità") { speedMenu() })
        overlay.addView(topBar, LinearLayout.LayoutParams(-1, -2))

        val middle = LinearLayout(this)
        middle.gravity = Gravity.CENTER
        middle.addView(textButton("⏮") { prev() })
        middle.addView(spacer(24))
        middle.addView(textButton("−10") { seekBy(-10000) })
        middle.addView(spacer(24))
        playBtn = textButton("❚❚", true) { if (player.isPlaying) player.pause() else player.play() }
        middle.addView(playBtn, LinearLayout.LayoutParams(dp(80), dp(80)))
        middle.addView(spacer(24))
        middle.addView(textButton("+10") { seekBy(10000) })
        middle.addView(spacer(24))
        middle.addView(textButton("⏭") { next() })
        overlay.addView(middle, LinearLayout.LayoutParams(-1, 0, 1f))

        val bottom = LinearLayout(this)
        bottom.gravity = Gravity.CENTER_VERTICAL
        bottom.setPadding(dp(14), dp(6), dp(14), dp(12))
        bottom.setBackgroundColor(0xAA000000.toInt())
        curView = TextView(this); curView.setTextColor(Color.WHITE); curView.textSize = 14f
        durView = TextView(this); durView.setTextColor(Color.WHITE); durView.textSize = 14f
        seek = SeekBar(this)
        seek.max = 1000
        seek.progressTintList = android.content.res.ColorStateList.valueOf(RED)
        seek.thumbTintList = android.content.res.ColorStateList.valueOf(YELLOW)
        seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
            override fun onProgressChanged(s: SeekBar, p: Int, fromUser: Boolean) { if (fromUser) curView.text = fmt(player.length * p / 1000) }
            override fun onStartTrackingTouch(s: SeekBar) { userSeeking = true; showControls(true) }
            override fun onStopTrackingTouch(s: SeekBar) {
                userSeeking = false
                if (player.length > 0) player.setTime(player.length * s.progress / 1000)
                showControls()
            }
        })
        bottom.addView(curView)
        bottom.addView(seek, LinearLayout.LayoutParams(0, -2, 1f))
        bottom.addView(durView)
        overlay.addView(bottom, LinearLayout.LayoutParams(-1, -2))

        root.addView(overlay, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        immersive()
    }

    private fun spacer(w: Int = 8): View { val v = View(this); v.layoutParams = LinearLayout.LayoutParams(dp(w), 1); return v }

    private fun immersive() {
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = (View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or View.SYSTEM_UI_FLAG_FULLSCREEN
            or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
            or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN)
    }

    private val hider = Runnable { if (player.isPlaying && !userSeeking) hideControls() }
    private fun showControls(sticky: Boolean = false) {
        overlay.visibility = View.VISIBLE
        ui.removeCallbacks(hider)
        if (!sticky) ui.postDelayed(hider, 4000)
    }
    private fun hideControls() { overlay.visibility = View.GONE; immersive() }

    private val ticker = object : Runnable {
        override fun run() {
            val len = player.length
            val t = player.time
            if (!userSeeking) {
                curView.text = fmt(t)
                durView.text = if (len > 0) fmt(len) else "LIVE"
                seek.progress = if (len > 0) (t * 1000 / len).toInt() else 0
            }
            if (resumeDone && t > 1000) remember(t, len, false)
            ui.postDelayed(this, 500)
        }
    }

    private fun fmt(ms: Long): String {
        if (ms < 0) return "--:--"
        val s = ms / 1000
        val h = s / 3600; val m = (s / 60) % 60; val sec = s % 60
        return if (h > 0) String.format("%d:%02d:%02d", h, m, sec) else String.format("%d:%02d", m, sec)
    }

    /* ---------- riproduzione ---------- */
    private fun playCurrent() {
        val it = items[index]
        resumeDone = it.resume <= 0
        subsAdded = false
        titleView.text = if (items.size > 1) "${it.title}   (${index + 1}/${items.size})" else it.title
        val media = Media(libVLC, Uri.parse(it.url))
        media.setHWDecoderEnabled(true, false)
        player.setMedia(media)
        media.release()
        player.play()
        showControls()
    }

    private fun onPlaying() {
        val it = items[index]
        if (!subsAdded) {
            subsAdded = true
            for (s in it.subs) try { player.addSlave(IMedia.Slave.Type.Subtitle, Uri.parse(s), false) } catch (e: Exception) { }
        }
        if (!resumeDone) {
            resumeDone = true
            player.setTime(it.resume)
            titleView.text = it.title + "  —  ripreso da " + fmt(it.resume)
        }
    }

    private fun remember(t: Long, len: Long, ended: Boolean) {
        val it = items[index]
        positions[it.url] = JSONObject().put("url", it.url).put("pos", t / 1000.0).put("dur", if (len > 0) len / 1000.0 else 0.0).put("ended", ended)
    }

    private fun onEnded() {
        remember(0, player.length, true)
        when {
            loop == 2 -> playCurrent()
            index + 1 < items.size -> { index++; playCurrent() }
            loop == 1 && items.size > 1 -> { index = 0; playCurrent() }
            else -> finishWithResult()
        }
    }

    private fun next() { if (index + 1 < items.size) { remember(player.time, player.length, false); index++; playCurrent() } }
    private fun prev() {
        if (player.time > 5000 || index == 0) { player.setTime(0); return }
        remember(player.time, player.length, false); index--; playCurrent()
    }
    private fun seekBy(ms: Long) {
        val len = player.length
        var t = player.time + ms
        if (t < 0) t = 0
        if (len > 0 && t > len - 1000) t = len - 1000
        player.setTime(t)
        showControls()
    }

    /* ---------- menu ---------- */
    private fun choose(title: String, labels: List<String>, selected: Int, onPick: (Int) -> Unit) {
        AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle(title)
            .setSingleChoiceItems(labels.toTypedArray(), selected) { d, which -> onPick(which); d.dismiss(); immersive() }
            .setNegativeButton("Chiudi") { d, _ -> d.dismiss(); immersive() }
            .show()
    }

    private fun audioMenu() {
        val tracks = player.audioTracks ?: emptyArray()
        if (tracks.isEmpty()) { titleView.text = "Nessuna traccia audio"; return }
        val cur = player.audioTrack
        choose("Tracce audio", tracks.map { it.name ?: ("Traccia " + it.id) }, tracks.indexOfFirst { it.id == cur }) { player.setAudioTrack(tracks[it].id) }
    }

    private fun subsMenu() {
        val tracks = player.spuTracks ?: emptyArray()
        val labels = tracks.map { if (it.id == -1) "Disattivati" else (it.name ?: ("Traccia " + it.id)) }.toMutableList()
        val delays = listOf("Ritardo +0,5 s", "Ritardo −0,5 s")
        labels.addAll(delays)
        val cur = player.spuTrack
        choose("Sottotitoli", labels, tracks.indexOfFirst { it.id == cur }) { w ->
            when {
                w < tracks.size -> player.setSpuTrack(tracks[w].id)
                w == tracks.size -> player.setSpuDelay(player.spuDelay + 500000)
                else -> player.setSpuDelay(player.spuDelay - 500000)
            }
        }
    }

    private fun scaleMenu() {
        choose("Formato immagine", scales.map { it.first }, scaleIndex) { scaleIndex = it; player.setVideoScale(scales[it].second) }
    }

    private fun speedMenu() {
        val rates = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f)
        choose("Velocità", rates.map { (if (it == 1f) "1x (normale)" else "${it}x") }, rates.indexOf(player.rate)) { player.setRate(rates[it]) }
    }

    /* ---------- uscita ---------- */
    private fun finishWithResult() {
        if (::player.isInitialized && resumeDone && player.time > 1000) remember(player.time, player.length, false)
        val arr = JSONArray()
        positions.values.forEach { arr.put(it) }
        setResult(RESULT_OK, Intent().putExtra(EXTRA_POSITIONS, arr.toString()))
        finish()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() { finishWithResult() }

    override fun onPause() {
        super.onPause()
        if (::player.isInitialized && player.isPlaying) player.pause()
    }

    override fun onDestroy() {
        ui.removeCallbacksAndMessages(null)
        if (::player.isInitialized) {
            player.stop()
            player.detachViews()
            player.release()
            libVLC.release()
        }
        super.onDestroy()
    }
}
