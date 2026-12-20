package com.sadhana.diary

import android.annotation.SuppressLint
import android.app.Activity
import android.Manifest
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.OpenableColumns
import android.provider.Settings
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Дневник садханы: страница из assets/index.html в WebView.
 * Записи лежат в файле sadhana.json во внутренней памяти приложения,
 * поэтому интернет не нужен, а обновление APK их не стирает.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private var pendingExport: String? = null
    private val lock = Any()

    private val dataFile: File get() = File(filesDir, "sadhana.json")
    private var preview: MediaPlayer? = null
    private val handler = Handler(Looper.getMainLooper())

    @SuppressLint("SetJavaScriptEnabled", "AddJavascriptInterface")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val dark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES

        web = WebView(this)
        web.setBackgroundColor(if (dark) 0xFF11141D.toInt() else 0xFFEEF1F5.toInt())
        setContentView(web)

        val s = web.settings
        s.javaScriptEnabled = true
        s.domStorageEnabled = true
        s.allowFileAccess = true
        s.setSupportZoom(false)

        web.addJavascriptInterface(Bridge(dark), "App")
        web.webViewClient = object : WebViewClient() {
            // Никаких переходов на другие страницы: приложение работает только со своей.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            @Deprecated("Deprecated in Java")
            override fun shouldOverrideUrlLoading(view: WebView, url: String): Boolean = true
        }
        web.loadUrl("file:///android_asset/index.html")
        handleAlarmIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleAlarmIntent(intent)
        callJs("window.onResume && window.onResume()")
    }

    /** Открыто из будильника: «Встал» в уведомлении — выключить звук и запомнить подъём для страницы. */
    private fun handleAlarmIntent(i: Intent?) {
        if (i == null) return
        if (i.getBooleanExtra(Alarm.EXTRA_WOKE, false)) {
            Alarm.stopRinging(this)
            Alarm.prefs(this).edit().putLong("pendingWake", System.currentTimeMillis()).apply()
            i.removeExtra(Alarm.EXTRA_WOKE)
        }
        showOverLock(AlarmService.ringing)
    }

    /** Пока звенит будильник — показываться поверх экрана блокировки и включать экран. */
    @Suppress("DEPRECATION")
    private fun showOverLock(on: Boolean) {
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(on)
            setTurnScreenOn(on)
        } else {
            val f = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            if (on) window.addFlags(f) else window.clearFlags(f)
        }
    }

    private fun stopPreview() {
        handler.removeCallbacksAndMessages(null)
        try { preview?.stop() } catch (e: Exception) { }
        preview?.release()
        preview = null
    }

    override fun onPause() {
        stopPreview()
        callJs("window.flush && window.flush()")
        web.onPause()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        web.onResume()
        callJs("window.onResume && window.onResume()")
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        // Если открыт большой таймер, «Назад» только сворачивает его.
        web.evaluateJavascript("(window.onBack ? window.onBack() : false)") { result ->
            if (result != "true") finish()
        }
    }

    private fun callJs(js: String) {
        runOnUiThread { web.evaluateJavascript(js, null) }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data
        when (requestCode) {
            REQ_EXPORT -> {
                val json = pendingExport
                pendingExport = null
                if (resultCode != RESULT_OK) return
                var ok = false
                if (uri != null && json != null) {
                    ok = try {
                        val maybe = try {
                            contentResolver.openOutputStream(uri, "wt")
                        } catch (e: Exception) {
                            contentResolver.openOutputStream(uri)
                        }
                        val out = maybe ?: throw IOException("no stream")
                        out.use { it.write(json.toByteArray(Charsets.UTF_8)) }
                        true
                    } catch (e: Exception) {
                        false
                    }
                }
                callJs("window.onBackupSaved($ok)")
            }
            REQ_SOUND -> {
                if (resultCode != RESULT_OK || uri == null) return
                try {
                    contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                } catch (e: Exception) { }
                var name = "Свой звук"
                try {
                    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                        if (c.moveToFirst()) name = c.getString(0) ?: name
                    }
                } catch (e: Exception) { }
                callJs("window.onSoundPicked(" + JSONObject.quote(uri.toString()) + "," + JSONObject.quote(name) + ")")
            }
            REQ_IMPORT -> {
                if (resultCode != RESULT_OK || uri == null) return
                val text: String? = try {
                    contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                } catch (e: Exception) {
                    null
                }
                val arg = if (text == null) "''" else JSONObject.quote(text)
                callJs("window.onBackupLoaded($arg)")
            }
        }
    }

    /** Методы, которые страница вызывает как window.App.*  */
    inner class Bridge(private val dark: Boolean) {

        @JavascriptInterface
        fun isDark(): Boolean = dark

        @JavascriptInterface
        fun load(): String = synchronized(lock) {
            val f = dataFile
            if (f.exists()) f.readText(Charsets.UTF_8) else ""
        }

        @JavascriptInterface
        fun save(json: String) {
            synchronized(lock) {
                val tmp = File(filesDir, "sadhana.json.tmp")
                tmp.writeText(json, Charsets.UTF_8)
                if (!tmp.renameTo(dataFile)) {
                    dataFile.writeText(json, Charsets.UTF_8)
                    tmp.delete()
                }
            }
        }

        @JavascriptInterface
        fun keepScreenOn(on: Boolean) {
            runOnUiThread {
                if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }

        @JavascriptInterface
        fun exportBackup(json: String, name: String) {
            runOnUiThread {
                pendingExport = json
                val i = Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/json")
                    .putExtra(Intent.EXTRA_TITLE, name)
                try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(i, REQ_EXPORT)
                } catch (e: Exception) {
                    pendingExport = null
                    web.evaluateJavascript("window.onBackupSaved(false)", null)
                }
            }
        }

        // ---------- будильник ----------

        /** Завести будильник на время atMs (миллисекунды, строкой). Ответ: "ok" | "inexact". */
        @JavascriptInterface
        fun setAlarm(atMs: String, sound: String, seconds: Int, fade: Boolean): String {
            val at = atMs.toDoubleOrNull()?.toLong() ?: return "error"
            val r = Alarm.schedule(this@MainActivity, at, sound, seconds, fade)
            if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread { requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQ_NOTIF) }
            }
            return r
        }

        @JavascriptInterface
        fun cancelAlarm() = Alarm.cancel(this@MainActivity)

        @JavascriptInterface
        fun stopAlarm() {
            Alarm.stopRinging(this@MainActivity)
            runOnUiThread { showOverLock(false) }
        }

        /** Состояние будильника для страницы (JSON). */
        @JavascriptInterface
        fun alarmInfo(): String {
            val c = this@MainActivity
            val o = JSONObject()
            o.put("at", Alarm.scheduledAt(c))
            o.put("ringing", AlarmService.ringing)
            o.put("volumeZero", AlarmService.alarmVolumeIsZero(c))
            var exact = true
            if (Build.VERSION.SDK_INT >= 31) {
                exact = (getSystemService(Context.ALARM_SERVICE) as AlarmManager).canScheduleExactAlarms()
            }
            o.put("exact", exact)
            var battery = true
            if (Build.VERSION.SDK_INT >= 23) {
                battery = (getSystemService(Context.POWER_SERVICE) as PowerManager).isIgnoringBatteryOptimizations(packageName)
            }
            o.put("batteryOk", battery)
            var notif = true
            if (Build.VERSION.SDK_INT >= 33) {
                notif = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            }
            o.put("notifOk", notif)
            if (!AlarmService.ringing) runOnUiThread { showOverLock(false) }
            return o.toString()
        }

        /** Время «Встал» из уведомления (мс) или 0; забирается один раз. */
        @JavascriptInterface
        fun takePendingWake(): String {
            val p = Alarm.prefs(this@MainActivity)
            val t = p.getLong("pendingWake", 0L)
            if (t > 0) p.edit().remove("pendingWake").apply()
            return t.toString()
        }

        /** Прослушать мелодию 8 секунд (громкостью будильника). */
        @JavascriptInterface
        fun previewSound(sound: String) {
            runOnUiThread {
                stopPreview()
                val mp = MediaPlayer()
                try {
                    mp.setAudioAttributes(AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    if (sound.startsWith("content:") || sound.startsWith("file:")) {
                        mp.setDataSource(this@MainActivity, Uri.parse(sound))
                    } else {
                        val afd = resources.openRawResourceFd(Alarm.SOUNDS[sound] ?: R.raw.alarm_birds_bells)
                        mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                        afd.close()
                    }
                    mp.prepare()
                    mp.start()
                    preview = mp
                    handler.postDelayed({ stopPreview(); callJs("window.onPreviewEnd && window.onPreviewEnd()") }, 8000)
                } catch (e: Exception) {
                    mp.release()
                    callJs("window.onPreviewEnd && window.onPreviewEnd(true)")
                }
            }
        }

        @JavascriptInterface
        fun stopPreviewSound() {
            runOnUiThread { stopPreview() }
        }

        /** Выбрать свой звук из телефона. Ответ придёт в window.onSoundPicked(uri, name). */
        @JavascriptInterface
        fun pickSound() {
            runOnUiThread {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("audio/*")
                try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(i, REQ_SOUND)
                } catch (e: Exception) { }
            }
        }

        /** Попросить систему не «усыплять» приложение, чтобы будильник срабатывал вовремя. */
        @JavascriptInterface
        fun openBatterySettings() {
            runOnUiThread {
                if (Build.VERSION.SDK_INT < 23) return@runOnUiThread
                try {
                    @SuppressLint("BatteryLife")
                    val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
                    startActivity(i)
                } catch (e: Exception) {
                    try { startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (e2: Exception) { }
                }
            }
        }

        /** Открыть настройки уведомлений приложения (если их запретили). */
        @JavascriptInterface
        fun openNotificationSettings() {
            runOnUiThread {
                try {
                    val i = if (Build.VERSION.SDK_INT >= 26)
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                    else Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                    startActivity(i)
                } catch (e: Exception) { }
            }
        }

        @JavascriptInterface
        fun importBackup() {
            runOnUiThread {
                val i = Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(i, REQ_IMPORT)
                } catch (e: Exception) {
                    web.evaluateJavascript("window.onBackupLoaded('')", null)
                }
            }
        }
    }

    companion object {
        private const val REQ_EXPORT = 1
        private const val REQ_IMPORT = 2
        private const val REQ_SOUND = 3
        private const val REQ_NOTIF = 4
    }
}
