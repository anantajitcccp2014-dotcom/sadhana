package com.sadhana.diary

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Calendar
import java.util.Locale

/**
 * Напоминание об отбое: каждый выбранный день в заданное время — мягкий звук и «мысль на ночь»
 * (на экране, а при желании вслух: своей записью или голосом телефона).
 * За preMin минут до этого — короткое предупреждение.
 */
object Bedtime {
    private const val PREFS = "bedtime"
    const val ACTION_PRE = "com.sadhana.diary.BED_PRE"
    const val ACTION_BED = "com.sadhana.diary.BED"
    const val ACTION_SNOOZE_FIRE = "com.sadhana.diary.BED_SNOOZE_FIRE"
    const val ACTION_SNOOZE = "com.sadhana.diary.BED_SNOOZE"
    const val EXTRA_SLEPT = "slept"
    const val CHANNEL = "bedtime"
    const val CHANNEL_PRE = "bedtime_pre3"   // без звука канала: колокольчик играет само приложение
    const val NOTIF_ID = 109
    const val NOTIF_PRE_ID = 110
    const val SNOOZE_MIN = 15

    fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun voiceFile(c: Context, id: String): File =
        File(File(c.filesDir, "voice"), id.replace(Regex("[^A-Za-z0-9_-]"), "_") + ".m4a")

    /** Настройки от страницы (JSON): on, minute, days (битовая маска пн=1 … вс=64), pre, preMin, speak, tts, thoughts. */
    fun configure(c: Context, json: String) {
        prefs(c).edit().putString("config", json).apply()
        reschedule(c)
    }

    fun config(c: Context): JSONObject =
        try { JSONObject(prefs(c).getString("config", "{}") ?: "{}") } catch (e: Exception) { JSONObject() }

    private fun pending(c: Context, action: String, code: Int): PendingIntent =
        PendingIntent.getBroadcast(c, code, Intent(c, BedtimeReceiver::class.java).setAction(action), Alarm.flags())

    private fun setExact(c: Context, at: Long, pi: PendingIntent) {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        try {
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else if (Build.VERSION.SDK_INT >= 23) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, at, pi)
            }
        } catch (e: SecurityException) {
            if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.set(AlarmManager.RTC_WAKEUP, at, pi)
        }
    }

    /** Ближайшее время отбоя позже after (или 0, если напоминание выключено). */
    fun nextBed(c: Context, after: Long): Long {
        val cfg = config(c)
        if (!cfg.optBoolean("on", false)) return 0L
        val minute = cfg.optInt("minute", 20 * 60)
        val days = cfg.optInt("days", 127)
        if (days == 0) return 0L
        val cal = Calendar.getInstance()
        cal.timeInMillis = after
        cal.set(Calendar.HOUR_OF_DAY, minute / 60)
        cal.set(Calendar.MINUTE, minute % 60)
        cal.set(Calendar.SECOND, 0)
        cal.set(Calendar.MILLISECOND, 0)
        for (i in 0..8) {
            // Calendar: вс=1, пн=2 … сб=7  →  бит: пн=0 … вс=6
            val bit = (cal.get(Calendar.DAY_OF_WEEK) + 5) % 7
            if (cal.timeInMillis > after && (days shr bit) and 1 == 1) return cal.timeInMillis
            cal.add(Calendar.DAY_OF_MONTH, 1)
        }
        return 0L
    }

    /** Поставить ближайшие «предупреждение» и «отбой». */
    fun reschedule(c: Context) {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val bedPi = pending(c, ACTION_BED, 11)
        val prePi = pending(c, ACTION_PRE, 10)
        am.cancel(bedPi)
        am.cancel(prePi)
        val now = System.currentTimeMillis()
        val bed = nextBed(c, now + 1000)
        prefs(c).edit().putLong("next", bed).apply()
        if (bed == 0L) return
        setExact(c, bed, bedPi)
        val cfg = config(c)
        if (cfg.optBoolean("pre", true)) {
            val preMs = cfg.optInt("preMin", 30) * 60_000L
            var b = bed
            if (b - preMs <= now) b = nextBed(c, b + 1000)   // для ближайшего отбоя уже поздно предупреждать
            if (b > 0) setExact(c, b - preMs, prePi)
        }
    }

    fun snooze(c: Context) {
        setExact(c, System.currentTimeMillis() + SNOOZE_MIN * 60_000L, pending(c, ACTION_SNOOZE_FIRE, 12))
        dismiss(c)
    }

    /** Убрать экран/уведомление отбоя (после «Лёг», «Ещё 15 минут» или «Закрыть»). */
    fun dismiss(c: Context) {
        prefs(c).edit().remove("shownAt").apply()
        c.stopService(Intent(c, BedtimeService::class.java))
        (c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).cancel(NOTIF_ID)
    }

    /** Следующая по кругу мысль. */
    fun nextThought(c: Context): Pair<String, String> {
        val arr = config(c).optJSONArray("thoughts") ?: JSONArray()
        if (arr.length() == 0) return Pair("", "Пора отдыхать. Спокойной ночи!")
        val p = prefs(c)
        val idx = (p.getInt("idx", -1) + 1) % arr.length()
        p.edit().putInt("idx", idx).apply()
        val o = arr.optJSONObject(idx) ?: JSONObject()
        return Pair(o.optString("id", ""), o.optString("text", ""))
    }

    fun ensureChannels(c: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL) == null) {
            val ch = NotificationChannel(CHANNEL, "Отбой", NotificationManager.IMPORTANCE_HIGH)
            ch.description = "Напоминание об отбое с мыслью на ночь"
            ch.setSound(null, null)   // звук и голос играет само приложение
            ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            nm.createNotificationChannel(ch)
        }
        if (nm.getNotificationChannel(CHANNEL_PRE) == null) {
            nm.deleteNotificationChannel("bedtime_pre2")
            val ch = NotificationChannel(CHANNEL_PRE, "Скоро отбой", NotificationManager.IMPORTANCE_DEFAULT)
            ch.description = "Предупреждение за полчаса до отбоя"
            ch.setSound(null, null)
            nm.createNotificationChannel(ch)
        }
    }

    @Suppress("DEPRECATION")
    fun builder(c: Context, channel: String): Notification.Builder =
        if (Build.VERSION.SDK_INT >= 26) Notification.Builder(c, channel)
        else Notification.Builder(c).setPriority(Notification.PRIORITY_HIGH)

    fun openApp(c: Context, code: Int, slept: Boolean): PendingIntent {
        val i = Intent(c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_SLEPT, slept)
        return PendingIntent.getActivity(c, code, i, Alarm.flags())
    }

    @Suppress("DEPRECATION")
    fun showPre(c: Context) {
        ensureChannels(c)
        val min = config(c).optInt("preMin", 30)
        val n = builder(c, CHANNEL_PRE)
            .setSmallIcon(R.drawable.ic_stat_alarm)
            .setContentTitle("Через $min минут отбой")
            .setContentText("Пора понемногу закругляться с делами.")
            .setContentIntent(openApp(c, 20, false))
            .setAutoCancel(true)
            .build()
        (c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(NOTIF_PRE_ID, n)
    }
}

class BedtimeReceiver : BroadcastReceiver() {
    /** Тихий колокольчик предупреждения — потоком будильника, чтобы звучал и на беззвучном. */
    private fun chime(c: Context) {
        val done = goAsync()
        try {
            val mp = MediaPlayer()
            mp.setAudioAttributes(AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ALARM)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
            mp.setDataSource(c, Uri.parse("android.resource://" + c.packageName + "/" + R.raw.bed_chime))
            mp.prepare()
            mp.setVolume(0.5f, 0.5f)
            mp.setOnCompletionListener { it.release(); done.finish() }
            mp.start()
        } catch (e: Exception) {
            done.finish()
        }
    }

    override fun onReceive(c: Context, intent: Intent) {
        when (intent.action) {
            Bedtime.ACTION_PRE -> {
                Bedtime.reschedule(c)
                Bedtime.showPre(c)
                chime(c)
            }
            Bedtime.ACTION_BED, Bedtime.ACTION_SNOOZE_FIRE -> {
                if (intent.action == Bedtime.ACTION_BED) Bedtime.reschedule(c)
                val s = Intent(c, BedtimeService::class.java)
                if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(s) else c.startService(s)
            }
            Bedtime.ACTION_SNOOZE -> Bedtime.snooze(c)
        }
    }
}

/** Мягкий звук → мысль вслух (своя запись или голос телефона) → уведомление остаётся. */
class BedtimeService : Service() {
    private var player: MediaPlayer? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private val handler = Handler(Looper.getMainLooper())
    private var started = false
    private var thoughtId = ""
    private var thoughtText = ""

    private val attrs: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)   // звучит и на беззвучном режиме (громкостью будильника)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (started) return START_NOT_STICKY
        started = true
        Bedtime.ensureChannels(this)
        val t = Bedtime.nextThought(this)
        thoughtId = t.first
        thoughtText = t.second
        Bedtime.prefs(this).edit()
            .putLong("shownAt", System.currentTimeMillis())
            .putString("thoughtId", thoughtId)
            .putString("thoughtText", thoughtText)
            .apply()
        startForeground(Bedtime.NOTIF_ID, buildNotification())

        val cfg = Bedtime.config(this)
        val speak = cfg.optBoolean("speak", true)
        val useTts = cfg.optBoolean("tts", true)
        val hasVoice = thoughtId.isNotEmpty() && Bedtime.voiceFile(this, thoughtId).exists()
        if (speak && !hasVoice && useTts) {
            tts = TextToSpeech(this) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    val r = tts?.setLanguage(Locale("ru", "RU")) ?: TextToSpeech.LANG_NOT_SUPPORTED
                    ttsReady = r != TextToSpeech.LANG_MISSING_DATA && r != TextToSpeech.LANG_NOT_SUPPORTED
                }
            }
        }
        // мягкий удар чаши, потом мысль
        play(Uri.parse("android.resource://$packageName/${R.raw.bed_bowl}"), 0.6f) {
            when {
                speak && hasVoice -> play(Uri.fromFile(Bedtime.voiceFile(this, thoughtId)), 1f) { finish() }
                speak && useTts -> speakTts()
                else -> finish()
            }
        }
        handler.postDelayed({ finish() }, 3 * 60_000L)   // на всякий случай
        return START_NOT_STICKY
    }

    private fun play(uri: Uri, volume: Float, then: () -> Unit) {
        try {
            player?.release()
            val mp = MediaPlayer()
            mp.setAudioAttributes(attrs)
            mp.setDataSource(this, uri)
            mp.prepare()
            mp.setVolume(volume, volume)
            mp.setOnCompletionListener { then() }
            mp.start()
            player = mp
        } catch (e: Exception) {
            then()
        }
    }

    private fun speakTts(tries: Int = 0) {
        val t = tts
        if (t == null || (!ttsReady && tries >= 20)) { finish(); return }
        if (!ttsReady) { handler.postDelayed({ speakTts(tries + 1) }, 250); return }
        t.setAudioAttributes(attrs)
        t.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {}
            override fun onDone(utteranceId: String?) { handler.post { finish() } }
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) { handler.post { finish() } }
        })
        t.setSpeechRate(0.92f)
        t.speak(spoken(thoughtText), TextToSpeech.QUEUE_FLUSH, Bundle(), "bed")
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(): Notification {
        val slept = Bedtime.openApp(this, 21, true)
        val open = Bedtime.openApp(this, 22, false)
        val snooze = PendingIntent.getBroadcast(
            this, 23, Intent(this, BedtimeReceiver::class.java).setAction(Bedtime.ACTION_SNOOZE), Alarm.flags()
        )
        return Bedtime.builder(this, Bedtime.CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_alarm)
            .setContentTitle("Пора отдыхать")
            .setContentText(thoughtText)
            .setStyle(Notification.BigTextStyle().bigText(thoughtText))
            .setCategory(Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(open)
            .setAutoCancel(true)
            .addAction(0, "Лёг", slept)
            .addAction(0, "Ещё ${Bedtime.SNOOZE_MIN} минут", snooze)
            .build()
    }

    private var finished = false
    @Suppress("DEPRECATION")
    private fun finish() {
        if (finished) return
        finished = true
        // звук закончился, а уведомление с мыслью остаётся
        if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_DETACH) else stopForeground(false)
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        try { player?.stop() } catch (e: Exception) { }
        player?.release()
        player = null
        tts?.shutdown()
        tts = null
        super.onDestroy()
    }

    companion object {
        /** Для голоса телефона: «Бхагавад-гита, 6.17» читается лучше как «глава 6, текст 17». */
        fun spoken(text: String): String =
            text.replace(Regex("(\\d+)\\.(\\d+)\\.(\\d+)"), "песнь $1, глава $2, текст $3")
                .replace(Regex("(\\d+)\\.(\\d+)"), "глава $1, текст $2")
                .replace("«", "").replace("»", "")
    }
}
