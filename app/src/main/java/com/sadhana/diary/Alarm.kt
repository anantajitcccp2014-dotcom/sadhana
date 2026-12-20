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
import android.media.AudioManager
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/**
 * Будильник «после отбоя». Настройки последнего заведённого будильника лежат в SharedPreferences,
 * чтобы пережить перезагрузку телефона и обновление приложения.
 */
object Alarm {
    private const val PREFS = "alarm"
    const val ACTION_FIRE = "com.sadhana.diary.ALARM_FIRE"
    const val ACTION_STOP = "com.sadhana.diary.ALARM_STOP"
    const val EXTRA_FROM_ALARM = "fromAlarm"
    const val EXTRA_WOKE = "woke"
    const val CHANNEL = "alarm"
    const val NOTIF_ID = 108

    /** Встроенные мелодии: id в настройках страницы → файл в res/raw. */
    val SOUNDS = mapOf(
        "birds_bells" to R.raw.alarm_birds_bells,
        "birds" to R.raw.alarm_birds,
        "bells" to R.raw.alarm_bells,
        "bowl" to R.raw.alarm_bowl
    )

    fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun flags(): Int = if (Build.VERSION.SDK_INT >= 23)
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    else PendingIntent.FLAG_UPDATE_CURRENT

    private fun firePending(c: Context): PendingIntent =
        PendingIntent.getBroadcast(c, 1, Intent(c, AlarmReceiver::class.java).setAction(ACTION_FIRE), flags())

    fun openAppPending(c: Context, code: Int, woke: Boolean): PendingIntent {
        val i = Intent(c, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(EXTRA_FROM_ALARM, true)
            .putExtra(EXTRA_WOKE, woke)
        return PendingIntent.getActivity(c, code, i, flags())
    }

    /** Завести будильник. Возвращает "ok" или "inexact" (если система не дала точный будильник). */
    fun schedule(c: Context, at: Long, sound: String, seconds: Int, fade: Boolean): String {
        prefs(c).edit()
            .putLong("at", at).putString("sound", sound)
            .putInt("seconds", seconds).putBoolean("fade", fade)
            .apply()
        return arm(c, at)
    }

    /** Поставить системный будильник на время at (также после перезагрузки). */
    fun arm(c: Context, at: Long): String {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pi = firePending(c)
        am.cancel(pi)
        return try {
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
                "inexact"
            } else {
                am.setAlarmClock(AlarmManager.AlarmClockInfo(at, openAppPending(c, 2, false)), pi)
                "ok"
            }
        } catch (e: SecurityException) {
            if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi)
            else am.set(AlarmManager.RTC_WAKEUP, at, pi)
            "inexact"
        }
    }

    fun cancel(c: Context) {
        val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(firePending(c))
        prefs(c).edit().remove("at").apply()
    }

    fun scheduledAt(c: Context): Long = prefs(c).getLong("at", 0L)

    fun stopRinging(c: Context) {
        c.stopService(Intent(c, AlarmService::class.java))
    }

    fun ensureChannel(c: Context) {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = c.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL) != null) return
        val ch = NotificationChannel(CHANNEL, "Будильник", NotificationManager.IMPORTANCE_HIGH)
        ch.description = "Будильник после отбоя"
        ch.setSound(null, null)          // звук играет само приложение, с нужной длительностью
        ch.enableVibration(false)
        ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        nm.createNotificationChannel(ch)
    }
}

/** Срабатывание будильника, а также перезапуск после перезагрузки и обновления. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, intent: Intent) {
        when (intent.action) {
            Alarm.ACTION_FIRE -> {
                Alarm.prefs(c).edit().remove("at").apply()
                val s = Intent(c, AlarmService::class.java)
                if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(s) else c.startService(s)
            }
            Alarm.ACTION_STOP -> Alarm.stopRinging(c)
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> {
                Bedtime.reschedule(c)
                val at = Alarm.scheduledAt(c)
                if (at > System.currentTimeMillis()) Alarm.arm(c, at)
                else if (at > 0) Alarm.prefs(c).edit().remove("at").apply()
            }
        }
    }
}

/** Играет мелодию заданное число секунд (с плавным нарастанием) и показывает уведомление. */
class AlarmService : Service() {
    private var player: MediaPlayer? = null
    private var wake: PowerManager.WakeLock? = null
    private val handler = Handler(Looper.getMainLooper())
    private var started = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (started) return START_NOT_STICKY
        started = true
        ringing = true
        Alarm.ensureChannel(this)
        startForeground(Alarm.NOTIF_ID, buildNotification())

        val p = Alarm.prefs(this)
        val seconds = p.getInt("seconds", 60).coerceIn(5, 1800)
        val fade = p.getBoolean("fade", true)
        val sound = p.getString("sound", "birds_bells") ?: "birds_bells"

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sadhana:alarm").apply {
            acquire((seconds + 30) * 1000L)
        }
        startPlayer(sound, fade, seconds)
        handler.postDelayed({ stopSelf() }, seconds * 1000L)

        // Показать экран «Доброе утро» (на заблокированном телефоне — поверх блокировки).
        try { Alarm.openAppPending(this, 3, false).send() } catch (e: Exception) { }
        return START_NOT_STICKY
    }

    private fun startPlayer(sound: String, fade: Boolean, seconds: Int) {
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build()
        val mp = MediaPlayer()
        try {
            mp.setAudioAttributes(attrs)
            if (sound.startsWith("content:") || sound.startsWith("file:")) {
                mp.setDataSource(this, Uri.parse(sound))
            } else {
                val res = Alarm.SOUNDS[sound] ?: R.raw.alarm_birds_bells
                val afd = resources.openRawResourceFd(res)
                mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                afd.close()
            }
            mp.prepare()
        } catch (e: Exception) {
            // свой файл недоступен — играем мелодию по умолчанию
            mp.reset()
            mp.setAudioAttributes(attrs)
            val afd = resources.openRawResourceFd(R.raw.alarm_birds_bells)
            mp.setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
            afd.close()
            mp.prepare()
        }
        mp.isLooping = true
        if (fade) {
            mp.setVolume(0.05f, 0.05f)
            val rampMs = (minOf(30, maxOf(5, seconds / 2)) * 1000L)
            val start = System.currentTimeMillis()
            val step = object : Runnable {
                override fun run() {
                    val k = ((System.currentTimeMillis() - start).toFloat() / rampMs).coerceIn(0.05f, 1f)
                    player?.setVolume(k, k)
                    if (k < 1f) handler.postDelayed(this, 250)
                }
            }
            handler.postDelayed(step, 250)
        }
        mp.start()
        player = mp
    }

    @Suppress("DEPRECATION")
    private fun buildNotification(): Notification {
        val open = Alarm.openAppPending(this, 4, false)
        val woke = Alarm.openAppPending(this, 5, true)
        val stop = PendingIntent.getBroadcast(
            this, 6, Intent(this, AlarmReceiver::class.java).setAction(Alarm.ACTION_STOP), Alarm.flags()
        )
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, Alarm.CHANNEL)
                else Notification.Builder(this).setPriority(Notification.PRIORITY_MAX)
        b.setSmallIcon(R.drawable.ic_stat_alarm)
            .setContentTitle("Доброе утро!")
            .setContentText("Будильник «Садханы»")
            .setCategory(Notification.CATEGORY_ALARM)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
        b.addAction(0, "Встал", woke)
        b.addAction(0, "Выключить", stop)
        return b.build()
    }

    @Suppress("DEPRECATION")
    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        try { player?.stop() } catch (e: Exception) { }
        player?.release()
        player = null
        try { if (wake?.isHeld == true) wake?.release() } catch (e: Exception) { }
        ringing = false
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            stopForeground(true)
        }
        super.onDestroy()
    }

    companion object {
        @Volatile var ringing = false

        fun alarmVolumeIsZero(c: Context): Boolean {
            val am = c.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            return am.getStreamVolume(AudioManager.STREAM_ALARM) == 0
        }
    }
}
