package expo.modules.mediadownloader

import android.content.Context
import android.content.ContentValues
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.util.Base64
import android.webkit.CookieManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.net.URL
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private const val TASKS_PREFERENCES = "mediasaver_downloads"
private const val TASKS_KEY = "tasks"
private const val SETTINGS_PREFERENCES = "mediasaver_settings"
private const val INCLUDE_THUMBNAIL_KEY = "includeThumbnail"
private const val DELETE_FILES_BY_DEFAULT_KEY = "deleteFilesByDefault"
private const val DELETE_TASKS_BY_DEFAULT_KEY = "deleteTasksByDefault"
private const val USE_SYSTEM_VPN_KEY = "useSystemVpn"
private const val PROXY_ENABLED_KEY = "proxyEnabled"
private const val PROXY_URL_KEY = "proxyUrl"
private const val X_COOKIES_FILE_NAME = "x-cookies.txt"
private const val DOWNLOAD_FOLDER = "MediaSaver"
private const val MAX_HTML_BYTES = 4L * 1024L * 1024L
private const val MAX_IMAGE_COUNT = 50
private const val DOUYIN_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
private const val BILIBILI_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
private const val BILIBILI_REFERER = "https://www.bilibili.com/"
private const val BILIBILI_API_ACCEPT = "application/json, text/plain, */*"
private const val X_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36"
private const val DEFAULT_USER_AGENT = "Mozilla/5.0 (Android) MediaSaver/1.0"
private const val DEFAULT_ACCEPT = "text/html,image/avif,image/webp,image/apng,image/*,*/*;q=0.8"
private val IMAGE_EXTENSIONS = setOf("jpg", "jpeg", "png", "webp", "gif", "avif")

private data class DouyinMedia(
  val title: String?,
  val videoUrl: String?,
  val imageUrls: List<String>,
)

private data class BilibiliStream(
  val url: String,
  val backupUrls: List<String> = emptyList(),
  val height: Int = 0,
  val bandwidth: Long = 0L,
)

private data class BilibiliMedia(
  val bvid: String,
  val pageUrl: String,
  val title: String?,
  val thumbnailUrl: String?,
  val video: BilibiliStream,
  val audio: BilibiliStream?,
)

private class BilibiliNotVideoException(message: String) : IllegalStateException(message)

private class BilibiliApiException(
  val apiCode: Int,
  message: String,
) : IllegalStateException(message)

private data class NetworkSettings(
  val useSystemVpn: Boolean = true,
  val proxyEnabled: Boolean = false,
  val proxyUrl: String = "",
)

private data class ParsedProxy(
  val proxy: Proxy,
  val proxyAuthorization: String? = null,
)

private data class TaskRecord(
  val id: String,
  val url: String,
  val platform: String,
  val maxHeight: Int,
  val includeThumbnail: Boolean,
  var title: String? = null,
  var status: String = "queued",
  var progress: Double = 0.0,
  var mediaCompleted: Int = 0,
  var mediaTotal: Int = 0,
  var outputUri: String? = null,
  var outputUris: List<String> = emptyList(),
  var errorCode: String? = null,
  var errorMessage: String? = null,
  var createdAt: Long = System.currentTimeMillis(),
  var updatedAt: Long = System.currentTimeMillis(),
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "id" to id,
    "url" to url,
    "platform" to platform,
    "title" to title,
    "status" to status,
    "progress" to progress,
    "mediaCompleted" to mediaCompleted,
    "mediaTotal" to mediaTotal,
    "outputUri" to outputUri,
    "outputUris" to outputUris,
    "errorCode" to errorCode,
    "errorMessage" to errorMessage,
    "createdAt" to createdAt,
    "updatedAt" to updatedAt,
  )

  fun toJson(): JSONObject = JSONObject().apply {
    put("id", id)
    put("url", url)
    put("platform", platform)
    put("maxHeight", maxHeight)
    put("includeThumbnail", includeThumbnail)
    put("title", title)
    put("status", status)
    put("progress", progress)
    put("mediaCompleted", mediaCompleted)
    put("mediaTotal", mediaTotal)
    put("outputUri", outputUri)
    put("outputUris", JSONArray(outputUris))
    put("errorCode", errorCode)
    put("errorMessage", errorMessage)
    put("createdAt", createdAt)
    put("updatedAt", updatedAt)
  }
}

class MediaDownloaderModule : Module() {
  private val lock = Any()
  private val tasks = LinkedHashMap<String, TaskRecord>()
  private val runningIds = ConcurrentHashMap.newKeySet<String>()
  private val runningThreads = ConcurrentHashMap<String, Thread>()
  private val executor: ExecutorService = Executors.newFixedThreadPool(2)
  private var initialized = false
  private var ytdlpUpdateAttempted = false
  private var context: Context? = null

  private val downloadDirectory: File
    get() = File(
      context?.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context?.filesDir,
      DOWNLOAD_FOLDER,
    )

  override fun definition() = ModuleDefinition {
    Name("MediaDownloader")

    Events("onTaskChanged")

    OnCreate {
      context = appContext.reactContext?.applicationContext
      applyNetworkRoute(readNetworkSettings())
      loadTasks()

      synchronized(lock) {
        tasks.values
          .filter { it.status in setOf("queued", "resolving", "downloading", "merging", "publishing") }
          .map { it.id }
          .forEach { id -> executor.submit { runTask(id) } }
      }
    }

    OnDestroy {
      executor.shutdownNow()
    }

    AsyncFunction("enqueueDownload") { request: Map<String, Any?>, promise: Promise ->
      val task = TaskRecord(
        id = UUID.randomUUID().toString(),
        url = request["url"] as? String ?: throw IllegalArgumentException("url is required"),
        platform = request["platform"] as? String ?: "youtube",
        maxHeight = (request["maxHeight"] as? Number)?.toInt() ?: 1080,
        includeThumbnail = request["includeThumbnail"] as? Boolean ?: false,
      )

      synchronized(lock) {
        tasks[task.id] = task
        persistTasksLocked()
      }
      emitTask(task)
      promise.resolve(task.toMap())
      executor.submit { runTask(task.id) }
    }

    AsyncFunction("listTasks") {
      synchronized(lock) {
        tasks.values.map { it.toMap() }
      }
    }

    AsyncFunction("getSettings") {
      val preferences = context?.getSharedPreferences(SETTINGS_PREFERENCES, Context.MODE_PRIVATE)
      mapOf(
        INCLUDE_THUMBNAIL_KEY to (preferences?.getBoolean(INCLUDE_THUMBNAIL_KEY, false) ?: false),
        DELETE_FILES_BY_DEFAULT_KEY to (preferences?.getBoolean(DELETE_FILES_BY_DEFAULT_KEY, false) ?: false),
        DELETE_TASKS_BY_DEFAULT_KEY to (preferences?.getBoolean(DELETE_TASKS_BY_DEFAULT_KEY, false) ?: false),
        USE_SYSTEM_VPN_KEY to (preferences?.getBoolean(USE_SYSTEM_VPN_KEY, true) ?: true),
        PROXY_ENABLED_KEY to (preferences?.getBoolean(PROXY_ENABLED_KEY, false) ?: false),
        PROXY_URL_KEY to (preferences?.getString(PROXY_URL_KEY, "") ?: ""),
        "xCookiesConfigured" to hasXCookies(),
      )
    }

    AsyncFunction("setSettings") { settings: Map<String, Any?> ->
      val preferences = context?.getSharedPreferences(SETTINGS_PREFERENCES, Context.MODE_PRIVATE)
        ?: return@AsyncFunction
      val editor = preferences.edit()
      (settings[INCLUDE_THUMBNAIL_KEY] as? Boolean)?.let { editor.putBoolean(INCLUDE_THUMBNAIL_KEY, it) }
      (settings[DELETE_FILES_BY_DEFAULT_KEY] as? Boolean)?.let { editor.putBoolean(DELETE_FILES_BY_DEFAULT_KEY, it) }
      (settings[DELETE_TASKS_BY_DEFAULT_KEY] as? Boolean)?.let { editor.putBoolean(DELETE_TASKS_BY_DEFAULT_KEY, it) }
      (settings[USE_SYSTEM_VPN_KEY] as? Boolean)?.let { editor.putBoolean(USE_SYSTEM_VPN_KEY, it) }
      (settings[PROXY_ENABLED_KEY] as? Boolean)?.let { editor.putBoolean(PROXY_ENABLED_KEY, it) }
      (settings[PROXY_URL_KEY] as? String)?.let { editor.putString(PROXY_URL_KEY, it.trim()) }
      editor.apply()
      applyNetworkRoute(readNetworkSettings())
    }

    AsyncFunction("captureXWebViewCookies") {
      val normalized = buildXWebViewCookieFile()
      validateXCookies(normalized)
      val file = xCookiesFile() ?: throw IllegalStateException("Application context unavailable")
      file.writeText(normalized)
    }

    AsyncFunction("clearXCookies") {
      xCookiesFile()?.delete()
      CookieManager.getInstance().removeAllCookies(null)
      CookieManager.getInstance().flush()
    }

    AsyncFunction("cleanupTasks") { taskIds: List<String>, deleteFiles: Boolean, deleteRecords: Boolean ->
      val candidates = synchronized(lock) {
        taskIds.mapNotNull { tasks[it] }
          .filter { it.status in setOf("failed", "completed", "partial", "canceled") }
          .toList()
      }

      if (deleteFiles) {
        val resolver = context?.contentResolver
        candidates
          .flatMap { task -> (task.outputUris + listOfNotNull(task.outputUri)).distinct() }
          .forEach { outputUri ->
            runCatching { resolver?.delete(Uri.parse(outputUri), null, null) }
          }
      }

      if (deleteRecords) {
        synchronized(lock) {
          candidates.forEach { tasks.remove(it.id) }
          persistTasksLocked()
        }
      }

      candidates.size
    }

    AsyncFunction("cancelDownload") { taskId: String ->
      YoutubeDL.getInstance().destroyProcessById(taskId)
      runningThreads[taskId]?.interrupt()
      updateTask(taskId) {
        it.status = "canceled"
        it.errorCode = null
        it.errorMessage = null
      }
    }

    AsyncFunction("retryDownload") { taskId: String ->
      val exists = synchronized(lock) {
        tasks[taskId]?.also {
          it.status = "queued"
          it.progress = 0.0
          it.mediaCompleted = 0
          it.mediaTotal = 0
          it.outputUri = null
          it.outputUris = emptyList()
          it.errorCode = null
          it.errorMessage = null
          it.updatedAt = System.currentTimeMillis()
          persistTasksLocked()
        } != null
      }
      if (!exists) {
        throw IllegalArgumentException("Unknown task: $taskId")
      }
      synchronized(lock) { tasks[taskId]?.let(::emitTask) }
      executor.submit { runTask(taskId) }
    }
  }

  private fun runTask(taskId: String) {
    if (!runningIds.add(taskId)) return
    runningThreads[taskId] = Thread.currentThread()

    try {
      val task = synchronized(lock) { tasks[taskId] } ?: return
      val networkSettings = readNetworkSettings()
      validateProxySettings(networkSettings)
      applyNetworkRoute(networkSettings)
      updateTask(taskId) {
        it.status = "resolving"
        it.progress = 0.02
      }

      downloadDirectory.mkdirs()
      if (isDirectImageUrl(task.url)) {
        val output = downloadImages(taskId, task, listOf(task.url))
        completeTask(taskId, output)
        return
      }

      if (task.platform == "douyin") {
        val parsed = runCatching { resolveDouyinMedia(task.url) }.getOrNull()
        if (parsed != null) {
          updateTask(taskId) {
            it.title = parsed.title ?: it.title
            it.mediaTotal = if (parsed.videoUrl != null) 1 else parsed.imageUrls.size
          }

          if (parsed.videoUrl != null) {
            val output = downloadDirectVideo(taskId, task, parsed.videoUrl)
            completeTask(taskId, output)
            return
          }

          if (parsed.imageUrls.isNotEmpty()) {
            val output = downloadImages(taskId, task, parsed.imageUrls)
            completeTask(taskId, output)
            return
          }
        }
      }

      if (task.platform == "bilibili") {
        try {
          val output = downloadBilibili(taskId, task)
          completeTask(taskId, output)
          return
        } catch (error: Throwable) {
          if (error is YoutubeDL.CanceledException || error is InterruptedException) {
            throw error
          }

          if (error is BilibiliNotVideoException) {
            // Bilibili also has image/opus posts. Only use the image parser when
            // the API explicitly says this is not a video, never after a 412.
            val imageUrls = runCatching { resolveImageUrls(task.url, task.platform) }.getOrDefault(emptyList())
            if (imageUrls.isNotEmpty()) {
              val output = downloadImages(taskId, task, imageUrls)
              completeTask(taskId, output)
              return
            }
          } else {
            // Keep yt-dlp as a second chance for cookies/older API variants.
            try {
              downloadVideo(taskId, task)
              return
            } catch (fallbackError: Throwable) {
              if (fallbackError is YoutubeDL.CanceledException || fallbackError is InterruptedException) {
                throw fallbackError
              }
              throw IllegalStateException(
                "哔哩哔哩专用解析失败：${shortError(error)}；备用解析失败：${shortError(fallbackError)}",
                fallbackError,
              )
            }
          }

          throw error
        }
      }

      try {
        downloadVideo(taskId, task)
      } catch (error: Throwable) {
        if (error is YoutubeDL.CanceledException || error is InterruptedException) {
          throw error
        }

        // Some public posts are image-only and are not exposed as a video by yt-dlp.
        // A small HTML/OG-image fallback keeps those posts useful without cookies.
        if (task.platform != "douyin" && task.platform != "bilibili" &&
          (task.platform != "x" || !isXNetworkFailure(error))) {
          val imageUrls = runCatching { resolveImageUrls(task.url, task.platform) }.getOrDefault(emptyList())
          if (imageUrls.isNotEmpty()) {
            val output = downloadImages(taskId, task, imageUrls)
            completeTask(taskId, output)
            return
          }
        }
        throw error
      }
    } catch (_: YoutubeDL.CanceledException) {
      updateTask(taskId) { it.status = "canceled" }
    } catch (_: InterruptedException) {
      updateTask(taskId) { it.status = "canceled" }
      Thread.currentThread().interrupt()
    } catch (error: Throwable) {
      updateTask(taskId) {
        it.status = "failed"
        it.errorCode = "DOWNLOAD_FAILED"
        it.errorMessage = userFacingError(error)
      }
    } finally {
      runningIds.remove(taskId)
      runningThreads.remove(taskId)
    }
  }

  private fun downloadVideo(taskId: String, task: TaskRecord) {
    ensureInitialized()
    val startedAt = System.currentTimeMillis()

    val infoRequest = YoutubeDLRequest(task.url).apply {
      addOption("--no-warnings")
      addYoutubeDlPlatformHeaders(this, task)
      addNetworkOptions(this)
    }
    val info = YoutubeDL.getInstance().getInfo(infoRequest)
    updateTask(taskId) {
      it.title = info.title ?: info.fulltitle ?: task.url
      it.mediaTotal = 1
      it.mediaCompleted = 0
    }

    val format = "bv*[height<=${task.maxHeight}][ext=mp4]+ba[ext=m4a]/b[height<=${task.maxHeight}][ext=mp4]/b[height<=${task.maxHeight}]/best"
    val outputTemplate = File(downloadDirectory, "%(extractor)s_%(id)s_%(title)s.%(ext)s").absolutePath
    val request = YoutubeDLRequest(task.url).apply {
      addOption("--no-playlist")
      addOption("--no-mtime")
      addOption("--windows-filenames")
      addOption("--newline")
      addOption("--merge-output-format", "mp4")
      addOption("--print", "after_move:filepath")
      addOption("--no-warnings")
      addOption("-f", format)
      addOption("-o", outputTemplate)
      addYoutubeDlPlatformHeaders(this, task)
      addNetworkOptions(this)
      if (task.includeThumbnail) {
        addOption("--write-thumbnail")
      }
    }

    updateTask(taskId) { it.status = "downloading" }
    val response = YoutubeDL.getInstance().execute(request, taskId) { progress, _, _ ->
      updateTask(taskId) {
        it.status = "downloading"
        it.progress = (progress / 100.0).coerceIn(0.02, 0.98)
      }
    }

    updateTask(taskId) { it.status = "publishing"; it.progress = 0.99 }
    val output = findOutputFiles(response.out, startedAt, task.includeThumbnail)
    if (output.isEmpty()) {
      throw IllegalStateException("下载完成但没有找到输出文件")
    }

    completeTask(taskId, output)
  }

  private fun downloadBilibili(taskId: String, task: TaskRecord): List<File> {
    ensureInitialized()
    val media = resolveBilibiliMedia(task.url, task.maxHeight)
    val title = media.title?.takeIf { it.isNotBlank() } ?: "bilibili_${media.bvid}"

    updateTask(taskId) {
      it.title = title
      it.mediaTotal = 1
      it.mediaCompleted = 0
      it.status = "resolving"
      it.progress = 0.08
    }

    val titlePart = safeFilePart(title)
    val filePrefix = "bilibili_${media.bvid}_${titlePart}_${task.id.take(8)}"
    val output = File(downloadDirectory, "$filePrefix.mp4")
    val thumbnail = if (task.includeThumbnail && !media.thumbnailUrl.isNullOrBlank()) {
      File(downloadDirectory, "${filePrefix}_thumbnail.jpg")
    } else {
      null
    }

    if (media.audio == null) {
      downloadBilibiliStream(
        taskId = taskId,
        streamName = "视频",
        stream = media.video,
        pageUrl = media.pageUrl,
        output = output,
        progressStart = 0.08,
        progressEnd = 0.94,
      )
    } else {
      val videoPart = File(downloadDirectory, ".$filePrefix.video.m4s")
      val audioPart = File(downloadDirectory, ".$filePrefix.audio.m4s")
      try {
        downloadBilibiliStream(
          taskId = taskId,
          streamName = "视频",
          stream = media.video,
          pageUrl = media.pageUrl,
          output = videoPart,
          progressStart = 0.08,
          progressEnd = 0.52,
        )
        downloadBilibiliStream(
          taskId = taskId,
          streamName = "音频",
          stream = media.audio,
          pageUrl = media.pageUrl,
          output = audioPart,
          progressStart = 0.52,
          progressEnd = 0.78,
        )
        updateTask(taskId) {
          it.status = "merging"
          it.progress = 0.80
        }
        mergeBilibiliStreams(taskId, videoPart, audioPart, output)
      } finally {
        videoPart.delete()
        audioPart.delete()
      }
    }

    val outputs = mutableListOf(output)
    if (thumbnail != null) {
      runCatching {
        downloadBilibiliThumbnail(taskId, task, media.thumbnailUrl!!, thumbnail)
      }.onSuccess {
        if (thumbnail.exists() && thumbnail.length() > 0) outputs += thumbnail
      }
    }

    updateTask(taskId) {
      it.status = "publishing"
      it.progress = 0.98
    }
    return outputs
  }

  private fun resolveBilibiliMedia(pageUrl: String, maxHeight: Int): BilibiliMedia {
    val resolvedUrl = resolveBilibiliRedirect(pageUrl)
    val bvid = findBilibiliBvid(pageUrl) ?: findBilibiliBvid(resolvedUrl)
      ?: throw BilibiliNotVideoException("哔哩哔哩链接中没有找到 BV 号")
    val resolvedUri = Uri.parse(resolvedUrl)
    val originalUri = Uri.parse(pageUrl)
    val pageNumber = (
      resolvedUri.getQueryParameter("p")?.toIntOrNull()
        ?: originalUri.getQueryParameter("p")?.toIntOrNull()
        ?: 1
      ).coerceAtLeast(1)

    val view = requestBilibiliJson(
      "https://api.bilibili.com/x/web-interface/view?bvid=$bvid",
      BILIBILI_REFERER,
    )
    val viewCode = view.optInt("code", -1)
    if (viewCode == -404 || viewCode == -400) {
      throw BilibiliNotVideoException("哔哩哔哩作品不存在或不是视频")
    }
    if (viewCode != 0) {
      throw BilibiliApiException(viewCode, "哔哩哔哩信息接口错误 ${viewCode}: ${view.optString("message", "未知错误")}")
    }

    val data = view.optJSONObject("data")
      ?: throw BilibiliNotVideoException("哔哩哔哩没有返回作品数据")
    val pages = data.optJSONArray("pages")
    val page = pages
      ?.optJSONObject((pageNumber - 1).coerceAtMost(pages.length() - 1))
    val cid = page?.optLong("cid", 0L)?.takeIf { it > 0 }
      ?: data.optLong("cid", 0L).takeIf { it > 0 }
      ?: throw BilibiliNotVideoException("哔哩哔哩作品没有可播放分 P")

    val playUrl = buildString {
      append("https://api.bilibili.com/x/player/playurl?")
      append("bvid=").append(bvid)
      append("&cid=").append(cid)
      append("&qn=").append(bilibiliQuality(maxHeight))
      append("&fnver=0&fnval=16&fourk=1")
    }
    val play = requestBilibiliJson(playUrl, "https://www.bilibili.com/video/$bvid")
    val playCode = play.optInt("code", -1)
    if (playCode != 0) {
      throw BilibiliApiException(playCode, "哔哩哔哩播放接口错误 ${playCode}: ${play.optString("message", "未知错误")}")
    }

    val playData = play.optJSONObject("data")
      ?: throw BilibiliNotVideoException("哔哩哔哩没有返回播放数据")
    val dash = playData.optJSONObject("dash")
    val video = selectBilibiliVideo(dash?.optJSONArray("video"), maxHeight)
    if (video != null) {
      val audio = selectBilibiliAudio(dash?.optJSONArray("audio"))
      return BilibiliMedia(
        bvid = bvid,
        pageUrl = "https://www.bilibili.com/video/$bvid${if (pageNumber > 1) "?p=$pageNumber" else ""}",
        title = data.optString("title", "").trim().takeIf { it.isNotBlank() },
        thumbnailUrl = data.optString("pic", "").takeIf { it.isNotBlank() },
        video = video,
        audio = audio,
      )
    }

    // Some older/low-quality responses expose a progressive durl instead of DASH.
    val progressive = playData.optJSONArray("durl")
      ?.optJSONObject(0)
      ?.optString("url", "")
      ?.takeIf { it.isNotBlank() }
    if (progressive != null) {
      return BilibiliMedia(
        bvid = bvid,
        pageUrl = "https://www.bilibili.com/video/$bvid${if (pageNumber > 1) "?p=$pageNumber" else ""}",
        title = data.optString("title", "").trim().takeIf { it.isNotBlank() },
        thumbnailUrl = data.optString("pic", "").takeIf { it.isNotBlank() },
        video = BilibiliStream(progressive),
        audio = null,
      )
    }

    throw BilibiliNotVideoException("哔哩哔哩没有返回可下载的视频流")
  }

  private fun resolveBilibiliRedirect(pageUrl: String): String {
    var current = pageUrl
    repeat(5) {
      val connection = openConnection(
        current,
        followRedirects = false,
        userAgent = BILIBILI_USER_AGENT,
        accept = DEFAULT_ACCEPT,
      )
      try {
        val responseCode = connection.responseCode
        val location = connection.getHeaderField("Location")
        if (responseCode in 300..399 && !location.isNullOrBlank()) {
          current = URL(URL(current), location).toString()
        } else {
          return current
        }
      } finally {
        connection.disconnect()
      }
    }
    return current
  }

  private fun requestBilibiliJson(apiUrl: String, referer: String): JSONObject {
    val connection = openConnection(
      apiUrl,
      userAgent = BILIBILI_USER_AGENT,
      accept = BILIBILI_API_ACCEPT,
    )
    connection.setRequestProperty("Referer", referer)
    connection.setRequestProperty("Origin", "https://www.bilibili.com")
    connection.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
    try {
      val responseCode = connection.responseCode
      val body = readResponseText(connection, 2L * 1024L * 1024L)
      if (responseCode !in 200..299) {
        throw IllegalStateException("哔哩哔哩接口返回 HTTP $responseCode")
      }
      val json = runCatching { JSONObject(body) }.getOrElse {
        throw IllegalStateException("哔哩哔哩接口返回的不是 JSON")
      }
      return json
    } finally {
      connection.disconnect()
    }
  }

  private fun selectBilibiliVideo(array: JSONArray?, maxHeight: Int): BilibiliStream? {
    val candidates = extractBilibiliStreams(array)
    if (candidates.isEmpty()) return null
    val eligible = candidates.filter { it.height <= 0 || it.height <= maxHeight }
    return (eligible.ifEmpty { candidates })
      .maxWithOrNull(compareBy<BilibiliStream> { it.height }.thenBy { it.bandwidth })
  }

  private fun selectBilibiliAudio(array: JSONArray?): BilibiliStream? {
    return extractBilibiliStreams(array)
      .maxWithOrNull(compareBy<BilibiliStream> { it.bandwidth })
  }

  private fun extractBilibiliStreams(array: JSONArray?): List<BilibiliStream> {
    if (array == null) return emptyList()
    val streams = mutableListOf<BilibiliStream>()
    for (index in 0 until array.length()) {
      val item = array.optJSONObject(index) ?: continue
      val url = listOf("baseUrl", "base_url")
        .asSequence()
        .mapNotNull { key -> item.optString(key, "").takeIf { it.isNotBlank() && it != "null" } }
        .firstOrNull()
        ?: continue
      val backups = listOf("backupUrl", "backup_url")
        .asSequence()
        .mapNotNull { key -> item.optJSONArray(key) }
        .flatMap { values -> (0 until values.length()).asSequence().mapNotNull { values.optString(it).takeIf(String::isNotBlank) } }
        .toList()
      streams += BilibiliStream(
        url = url,
        backupUrls = backups,
        height = item.optInt("height", 0),
        bandwidth = item.optLong("bandwidth", 0L),
      )
    }
    return streams
  }

  private fun downloadBilibiliStream(
    taskId: String,
    streamName: String,
    stream: BilibiliStream,
    pageUrl: String,
    output: File,
    progressStart: Double,
    progressEnd: Double,
  ) {
    val candidates = (listOf(stream.url) + stream.backupUrls).distinct()
    var lastError: Throwable? = null
    candidates.forEach { candidate ->
      if (Thread.currentThread().isInterrupted) throw InterruptedException()
      output.delete()
      try {
        val connection = openConnection(
          candidate,
          followRedirects = true,
          userAgent = BILIBILI_USER_AGENT,
          accept = "*/*",
        )
        connection.setRequestProperty("Referer", pageUrl)
        connection.setRequestProperty("Origin", "https://www.bilibili.com")
        connection.setRequestProperty("Accept-Encoding", "identity")
        try {
          val responseCode = connection.responseCode
          if (responseCode !in 200..299) {
            throw IllegalStateException("HTTP $responseCode")
          }
          val contentType = connection.contentType?.substringBefore(';')?.lowercase()
          if (contentType != null && (contentType.startsWith("text/") || contentType == "application/json")) {
            throw IllegalStateException("返回的不是媒体文件")
          }

          val expectedBytes = connection.contentLengthLong
          var copied = 0L
          updateTask(taskId) {
            it.status = "downloading"
            it.progress = progressStart
          }
          connection.inputStream.use { input ->
            output.outputStream().use { sink ->
              val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
              var count: Int
              while (input.read(buffer).also { count = it } >= 0) {
                if (Thread.currentThread().isInterrupted) throw InterruptedException()
                if (count == 0) continue
                sink.write(buffer, 0, count)
                copied += count
                if (expectedBytes > 0) {
                  updateTask(taskId) {
                    it.status = "downloading"
                    it.progress = (progressStart + (progressEnd - progressStart) * copied / expectedBytes)
                      .coerceIn(progressStart, progressEnd)
                  }
                }
              }
            }
          }
          if (copied <= 0L) throw IllegalStateException("文件为空")
          updateTask(taskId) {
            it.status = "downloading"
            it.progress = progressEnd
          }
          return
        } finally {
          connection.disconnect()
        }
      } catch (error: Throwable) {
        output.delete()
        if (error is InterruptedException) throw error
        lastError = error
      }
    }
    throw IllegalStateException("哔哩哔哩${streamName}下载失败：${lastError?.message ?: "没有可用地址"}", lastError)
  }

  private fun mergeBilibiliStreams(taskId: String, video: File, audio: File, output: File) {
    val appContext = context ?: throw IllegalStateException("Application context unavailable")
    val ffmpeg = File(appContext.applicationInfo.nativeLibraryDir, "libffmpeg.so")
    if (!ffmpeg.exists()) {
      throw IllegalStateException("FFmpeg 不可用，请重新安装应用")
    }

    val command = listOf(
      ffmpeg.absolutePath,
      "-hide_banner",
      "-loglevel", "error",
      "-nostdin",
      "-y",
      "-i", video.absolutePath,
      "-i", audio.absolutePath,
      "-map", "0:v:0",
      "-map", "1:a:0",
      "-c:v", "copy",
      "-c:a", "copy",
      "-movflags", "+faststart",
      output.absolutePath,
    )
    val process = try {
      ProcessBuilder(command)
        .redirectErrorStream(true)
        .apply {
          val nativeLibraryDir = appContext.applicationInfo.nativeLibraryDir
          val ffmpegLibraryDir = File(
            appContext.noBackupFilesDir,
            "youtubedl-android/packages/ffmpeg/usr/lib",
          )
          val existingLibraryPath = environment()["LD_LIBRARY_PATH"].orEmpty()
          environment()["LD_LIBRARY_PATH"] = listOf(
            ffmpegLibraryDir.absolutePath,
            nativeLibraryDir,
            existingLibraryPath,
          )
            .filter { it.isNotBlank() }
            .joinToString(File.pathSeparator)
        }
        .start()
    } catch (error: Throwable) {
      throw IllegalStateException("无法启动 FFmpeg", error)
    }

    val ffmpegOutput = StringBuilder()
    try {
      process.inputStream.bufferedReader().useLines { lines ->
        lines.forEach { line ->
          if (ffmpegOutput.length < 2_000) ffmpegOutput.append(line).append('\n')
          if (Thread.currentThread().isInterrupted) throw InterruptedException()
        }
      }
      val exitCode = process.waitFor()
      if (exitCode != 0 || !output.exists() || output.length() <= 0L) {
        output.delete()
        val detail = ffmpegOutput.toString().trim().lineSequence().firstOrNull().orEmpty()
        throw IllegalStateException("FFmpeg 合并失败${if (detail.isNotBlank()) "：$detail" else ""}")
      }
      updateTask(taskId) {
        it.status = "merging"
        it.progress = 0.94
      }
    } catch (error: InterruptedException) {
      process.destroyForcibly()
      output.delete()
      throw error
    } finally {
      if (process.isAlive) process.destroyForcibly()
    }
  }

  private fun downloadBilibiliThumbnail(
    taskId: String,
    task: TaskRecord,
    imageUrl: String,
    output: File,
  ) {
    val connection = openConnection(
      imageUrl,
      userAgent = BILIBILI_USER_AGENT,
      accept = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    )
    connection.setRequestProperty("Referer", BILIBILI_REFERER)
    try {
      val responseCode = connection.responseCode
      if (responseCode !in 200..299) throw IllegalStateException("封面返回 HTTP $responseCode")
      val contentType = connection.contentType?.substringBefore(';')?.lowercase()
      if (contentType != null && !contentType.startsWith("image/")) {
        throw IllegalStateException("封面不是图片文件")
      }
      connection.inputStream.use { input ->
        output.outputStream().use { sink -> input.copyTo(sink) }
      }
      if (output.length() <= 0L) throw IllegalStateException("封面为空")
      updateTask(taskId) { it.progress = 0.96 }
    } finally {
      connection.disconnect()
    }
  }

  private fun bilibiliQuality(maxHeight: Int): Int {
    return when {
      maxHeight >= 1080 -> 80
      maxHeight >= 720 -> 64
      else -> 32
    }
  }

  private fun findBilibiliBvid(value: String): String? {
    return Regex("BV[0-9A-Za-z]{10}").find(value)?.value
  }

  private fun addYoutubeDlPlatformHeaders(request: YoutubeDLRequest, task: TaskRecord) {
    when (task.platform) {
      "douyin" -> {
        request.addOption("--user-agent", DOUYIN_USER_AGENT)
        request.addOption("--add-header", "Referer:https://www.douyin.com/")
      }
      "bilibili" -> {
        request.addOption("--user-agent", BILIBILI_USER_AGENT)
        request.addOption("--add-header", "Referer:$BILIBILI_REFERER")
        request.addOption("--add-header", "Origin:https://www.bilibili.com")
      }
      "x" -> {
        // Public posts can use syndication. X marks some media as age-restricted
        // and only exposes those formats to an authenticated session, so pass
        // the optional private cookies file and let yt-dlp use its logged-in API.
        request.addOption("--user-agent", X_USER_AGENT)
        request.addOption("--add-header", "Referer:https://x.com/")
        request.addOption("--add-header", "Accept-Language:en-US,en;q=0.9")
        val cookies = xCookiesFile()?.takeIf { it.isFile && it.length() > 0L }
        if (cookies != null) {
          request.addOption("--cookies", cookies.absolutePath)
          request.addOption("--extractor-args", "twitter:api=graphql")
        } else {
          request.addOption("--extractor-args", "twitter:api=syndication")
        }
        // Force IPv4 as some Android networks return EAI_NODATA for X hosts.
        request.addOption("--force-ipv4")
      }
    }
  }

  private fun addNetworkOptions(request: YoutubeDLRequest) {
    val settings = readNetworkSettings()
    if (settings.proxyEnabled && settings.proxyUrl.isNotBlank()) {
      request.addOption("--proxy", normalizeProxyUrl(settings.proxyUrl))
    }
  }

  private fun isXNetworkFailure(error: Throwable): Boolean {
    return generateSequence(error) { it.cause }
      .mapNotNull { it.message }
      .any { message ->
        message.contains("Unable to download JSON metadata", ignoreCase = true) ||
          message.contains("No address associated with hostname", ignoreCase = true) ||
          message.contains("Could not retrieve guest token", ignoreCase = true) ||
          message.contains("Error(s) while querying API", ignoreCase = true) ||
          message.contains("HTTP Error", ignoreCase = true)
      }
  }

  private fun userFacingError(error: Throwable): String {
    val message = error.message?.lineSequence()?.firstOrNull().orEmpty()
    if (message.contains("No address associated with hostname", ignoreCase = true) ||
      message.contains("Connection refused", ignoreCase = true) ||
      message.contains("Network is unreachable", ignoreCase = true) ||
      message.contains("timed out", ignoreCase = true)) {
      return "X 解析失败：当前网络无法访问 X 服务，请切换网络或代理后重试"
    }
    return message.take(180).ifBlank { "下载失败" }
  }

  private fun shortError(error: Throwable): String {
    return error.message?.lineSequence()?.firstOrNull()?.take(160)
      ?: error::class.java.simpleName
  }

  private fun xCookiesFile(): File? {
    return context?.filesDir?.let { File(it, X_COOKIES_FILE_NAME) }
  }

  private fun hasXCookies(): Boolean {
    return xCookiesFile()?.let { it.isFile && it.length() > 0L } == true
  }

  private fun buildXWebViewCookieFile(): String {
    val cookieManager = CookieManager.getInstance()
    cookieManager.flush()
    val lines = linkedMapOf<Pair<String, String>, String>()

    fun appendCookies(domain: String, cookieHeader: String?) {
      cookieHeader.orEmpty()
        .split(';')
        .map(String::trim)
        .filter { it.isNotBlank() }
        .forEach { pair ->
          val separator = pair.indexOf('=')
          if (separator <= 0) return@forEach
          val name = pair.substring(0, separator).trim()
          val value = pair.substring(separator + 1).trim()
          if (name.isNotBlank() && value.isNotBlank()) {
            lines[domain to name] = "$domain\tTRUE\t/\tTRUE\t0\t$name\t$value"
          }
        }
    }

    appendCookies(".x.com", cookieManager.getCookie("https://x.com/"))
    appendCookies(".x.com", cookieManager.getCookie("https://api.x.com/"))
    appendCookies(".twitter.com", cookieManager.getCookie("https://twitter.com/"))
    appendCookies(".twitter.com", cookieManager.getCookie("https://api.twitter.com/"))

    return buildString {
      appendLine("# Netscape HTTP Cookie File")
      lines.values.forEach(::appendLine)
    }.trim()
  }

  private fun validateXCookies(contents: String) {
    if (contents.isBlank()) {
      throw IllegalArgumentException("X cookies 文件为空")
    }

    val firstLine = contents.lineSequence().firstOrNull { it.isNotBlank() }.orEmpty()
    if (!firstLine.startsWith("# HTTP Cookie File") && !firstLine.startsWith("# Netscape HTTP Cookie File")) {
      throw IllegalArgumentException("X cookies 必须是 Netscape/Mozilla cookies.txt 格式")
    }

    val hasAuthToken = contents.lineSequence().any { line ->
      !line.startsWith("#") && Regex("(?:^|\\t)auth_token(?:\\t|$)", RegexOption.IGNORE_CASE).containsMatchIn(line)
    }
    if (!hasAuthToken) {
      throw IllegalArgumentException("X cookies 文件中没有找到 auth_token，请导出登录后的 X cookies")
    }
  }

  private fun downloadDirectVideo(taskId: String, task: TaskRecord, mediaUrl: String): List<File> {
    val connection = openConnection(
      mediaUrl,
      followRedirects = true,
      userAgent = DOUYIN_USER_AGENT,
      accept = "video/mp4,video/*;q=0.9,*/*;q=0.8",
    )
    connection.setRequestProperty("Referer", "https://www.douyin.com/")

    try {
      val responseCode = connection.responseCode
      if (responseCode !in 200..299) {
        throw IllegalStateException("视频服务器返回 HTTP $responseCode")
      }

      val contentType = connection.contentType?.substringBefore(';')?.lowercase()
      if (contentType != null && (contentType.startsWith("text/") || contentType == "application/json")) {
        throw IllegalStateException("抖音返回的不是视频文件")
      }

      val title = task.title?.let(::safeFilePart) ?: "douyin"
      val output = File(downloadDirectory, "${title}_${task.id.take(8)}.mp4")
      val expectedBytes = connection.contentLengthLong
      var copied = 0L

      updateTask(taskId) {
        it.status = "downloading"
        it.mediaCompleted = 0
        it.mediaTotal = 1
      }

      connection.inputStream.use { input ->
        output.outputStream().use { sink ->
          val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
          var count: Int
          while (input.read(buffer).also { count = it } >= 0) {
            if (Thread.currentThread().isInterrupted) {
              throw InterruptedException()
            }
            if (count == 0) continue
            sink.write(buffer, 0, count)
            copied += count
            if (expectedBytes > 0) {
              updateTask(taskId) {
                it.status = "downloading"
                it.progress = (copied.toDouble() / expectedBytes).coerceIn(0.02, 0.98)
              }
            }
          }
        }
      }

      if (copied == 0L) {
        output.delete()
        throw IllegalStateException("抖音视频为空")
      }

      updateTask(taskId) { it.status = "publishing"; it.progress = 0.99 }
      return listOf(output)
    } finally {
      connection.disconnect()
    }
  }

  private fun resolveDouyinMedia(pageUrl: String): DouyinMedia {
    val resolvedUrl = resolveDouyinRedirect(pageUrl)
    val candidates = linkedSetOf(resolvedUrl)
    val resolvedUri = Uri.parse(resolvedUrl)
    val contentId = resolvedUri.getQueryParameter("modal_id")
      ?: resolvedUri.pathSegments
        .lastOrNull()
        ?.takeIf { it.matches(Regex("\\d{8,}")) }

    if (!contentId.isNullOrBlank()) {
      candidates += "https://www.iesdouyin.com/share/video/$contentId"
    }

    var lastError: Throwable? = null
    candidates.forEach { candidate ->
      try {
        return parseDouyinHtml(readHtml(candidate, DOUYIN_USER_AGENT))
      } catch (error: Throwable) {
        lastError = error
      }
    }

    throw lastError ?: IllegalStateException("无法读取抖音作品页")
  }

  private fun resolveDouyinRedirect(pageUrl: String): String {
    var current = pageUrl
    repeat(5) {
      val connection = openConnection(
        current,
        followRedirects = false,
        userAgent = DOUYIN_USER_AGENT,
        accept = DEFAULT_ACCEPT,
      )
      try {
        val responseCode = connection.responseCode
        val location = connection.getHeaderField("Location")
        if (responseCode in 300..399 && !location.isNullOrBlank()) {
          current = URL(URL(current), location).toString()
        } else {
          return current
        }
      } finally {
        connection.disconnect()
      }
    }
    return current
  }

  private fun readHtml(pageUrl: String, userAgent: String): String {
    val connection = openConnection(pageUrl, userAgent = userAgent, accept = DEFAULT_ACCEPT)
    try {
      val responseCode = connection.responseCode
      if (responseCode !in 200..299) {
        throw IllegalStateException("抖音页面返回 HTTP $responseCode")
      }

      val builder = StringBuilder()
      connection.inputStream.bufferedReader().use { reader ->
        val buffer = CharArray(8192)
        while (builder.length.toLong() < MAX_HTML_BYTES) {
          val count = reader.read(buffer)
          if (count < 0) break
          if (count > 0) {
            val remaining = (MAX_HTML_BYTES - builder.length).coerceAtLeast(0).toInt()
            builder.append(buffer, 0, minOf(count, remaining))
          }
        }
      }
      return builder.toString()
    } finally {
      connection.disconnect()
    }
  }

  private fun readResponseText(connection: HttpURLConnection, maxChars: Long): String {
    val stream = connection.errorStream ?: connection.inputStream
    val builder = StringBuilder()
    stream.bufferedReader().use { reader ->
      val buffer = CharArray(8192)
      while (builder.length.toLong() < maxChars) {
        val count = reader.read(buffer)
        if (count < 0) break
        if (count > 0) {
          val remaining = (maxChars - builder.length).coerceAtLeast(0).toInt()
          builder.append(buffer, 0, minOf(count, remaining))
        }
      }
    }
    return builder.toString()
  }

  private fun parseDouyinHtml(html: String): DouyinMedia {
    val jsonText = extractBalancedJson(html, "window._ROUTER_DATA")
    val root = JSONObject(jsonText)
    val videoInfo = findObjectWithKey(root, "videoInfoRes")
      ?: throw IllegalStateException("抖音页面没有视频数据")
    val item = videoInfo.optJSONArray("item_list")?.optJSONObject(0)
      ?: throw IllegalStateException("抖音页面没有作品数据")

    val imageUrls = extractDouyinImageUrls(item)
    val videoUrl = if (imageUrls.isEmpty()) {
      val playUrls = item.optJSONObject("video")
        ?.optJSONObject("play_addr")
        ?.optJSONArray("url_list")
      val playUrl = firstNonBlank(playUrls)
      playUrl?.replace("playwm", "play")
    } else {
      null
    }

    if (videoUrl.isNullOrBlank() && imageUrls.isEmpty()) {
      throw IllegalStateException("抖音作品没有可下载媒体")
    }

    return DouyinMedia(
      title = item.optString("desc", "").trim().takeIf { it.isNotBlank() },
      videoUrl = videoUrl,
      imageUrls = imageUrls,
    )
  }

  private fun extractDouyinImageUrls(item: JSONObject): List<String> {
    val images = item.optJSONArray("images") ?: return emptyList()
    val urls = mutableListOf<String>()

    for (index in 0 until images.length()) {
      val image = images.optJSONObject(index) ?: continue
      val candidates = image.optJSONArray("download_url_list")
        ?: image.optJSONArray("url_list")
        ?: continue
      val selected = (0 until candidates.length())
        .mapNotNull { candidates.optString(it).takeIf(String::isNotBlank) }
        .firstOrNull { !it.contains(".webp", ignoreCase = true) }
        ?: candidates.optString(0).takeIf(String::isNotBlank)
      if (selected != null && isAllowedImageUrl(selected, "douyin")) {
        urls += decodeUrl(selected, "https://www.douyin.com/")
      }
    }

    return urls.distinct().take(MAX_IMAGE_COUNT)
  }

  private fun firstNonBlank(array: JSONArray?): String? {
    if (array == null) return null
    for (index in 0 until array.length()) {
      val value = array.optString(index).takeIf(String::isNotBlank)
      if (value != null) return value
    }
    return null
  }

  private fun extractBalancedJson(html: String, marker: String): String {
    val markerIndex = html.indexOf(marker)
    if (markerIndex < 0) throw IllegalStateException("抖音页面没有路由数据")

    val start = html.indexOf('{', markerIndex)
    if (start < 0) throw IllegalStateException("抖音路由数据格式异常")

    var depth = 0
    var quote: Char? = null
    var escaped = false
    for (index in start until html.length) {
      val char = html[index]
      if (quote != null) {
        if (escaped) {
          escaped = false
        } else if (char == '\\') {
          escaped = true
        } else if (char == quote) {
          quote = null
        }
        continue
      }

      when (char) {
        '"', '\'' -> quote = char
        '{' -> depth += 1
        '}' -> {
          depth -= 1
          if (depth == 0) return html.substring(start, index + 1)
        }
      }
    }

    throw IllegalStateException("抖音路由数据不完整")
  }

  private fun findObjectWithKey(value: Any?, key: String): JSONObject? {
    when (value) {
      is JSONObject -> {
        value.optJSONObject(key)?.let { return it }
        val keys = value.keys()
        while (keys.hasNext()) {
          findObjectWithKey(value.opt(keys.next()), key)?.let { return it }
        }
      }
      is JSONArray -> {
        for (index in 0 until value.length()) {
          findObjectWithKey(value.opt(index), key)?.let { return it }
        }
      }
    }
    return null
  }

  private fun completeTask(taskId: String, output: List<File>) {
    if (output.isEmpty()) {
      throw IllegalStateException("下载完成但没有找到输出文件")
    }

    val published = output.map { publishToDownloads(it) }

    updateTask(taskId) {
      it.status = "completed"
      it.progress = 1.0
      it.mediaCompleted = published.size
      it.mediaTotal = maxOf(it.mediaTotal, published.size)
      it.outputUri = published.first().toString()
      it.outputUris = published.map(Uri::toString)
    }
  }

  private fun downloadImages(taskId: String, task: TaskRecord, urls: List<String>): List<File> {
    val uniqueUrls = urls.distinct().take(MAX_IMAGE_COUNT)
    if (uniqueUrls.isEmpty()) return emptyList()

    updateTask(taskId) {
      it.status = "downloading"
      it.mediaCompleted = 0
      it.mediaTotal = uniqueUrls.size
    }

    val outputs = mutableListOf<File>()
    uniqueUrls.forEachIndexed { index, imageUrl ->
      val output = downloadImage(taskId, task, imageUrl, index, uniqueUrls.size)
      outputs += output
      updateTask(taskId) {
        it.mediaCompleted = outputs.size
        it.progress = (outputs.size.toDouble() / uniqueUrls.size).coerceIn(0.05, 0.98)
      }
    }
    return outputs
  }

  private fun downloadImage(taskId: String, task: TaskRecord, imageUrl: String, index: Int, total: Int): File {
    val connection = openConnection(imageUrl)
    try {
      val responseCode = connection.responseCode
      if (responseCode !in 200..299) {
        throw IllegalStateException("图片服务器返回 HTTP $responseCode")
      }

      val contentType = connection.contentType?.substringBefore(';')?.lowercase()
      if (contentType != null && !contentType.startsWith("image/")) {
        throw IllegalStateException("链接不是图片文件")
      }

      val extension = imageExtension(imageUrl, contentType)
      val title = task.title?.let(::safeFilePart) ?: "image"
      val output = File(downloadDirectory, "${title}_${task.id.take(8)}_${index + 1}.$extension")
      val expectedBytes = connection.contentLengthLong
      connection.inputStream.use { input ->
        output.outputStream().use { sink ->
          val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
          var copied = 0L
          var count: Int
          while (input.read(buffer).also { count = it } >= 0) {
            if (Thread.currentThread().isInterrupted) {
              throw InterruptedException()
            }
            if (count == 0) continue
            sink.write(buffer, 0, count)
            copied += count
            if (expectedBytes > 0) {
              val itemProgress = copied.toDouble() / expectedBytes
              updateTask(taskId) {
                it.status = "downloading"
                it.progress = ((index + itemProgress) / total).coerceIn(0.02, 0.98)
              }
            }
          }
        }
      }
      return output
    } finally {
      connection.disconnect()
    }
  }

  private fun resolveImageUrls(pageUrl: String, platform: String): List<String> {
    val connection = openConnection(pageUrl)
    val html = try {
      val responseCode = connection.responseCode
      if (responseCode !in 200..299) return emptyList()
      connection.inputStream.bufferedReader().use { reader ->
        val builder = StringBuilder()
        var totalBytes = 0L
        val buffer = CharArray(8192)
        var count: Int
        while (reader.read(buffer).also { count = it } >= 0 && totalBytes < MAX_HTML_BYTES) {
          if (count == 0) continue
          val remaining = (MAX_HTML_BYTES - totalBytes).coerceAtLeast(0).toInt()
          builder.append(buffer, 0, minOf(count, remaining))
          totalBytes += count
        }
        builder.toString()
      }
    } finally {
      connection.disconnect()
    }

    val candidates = mutableListOf<String>()
    val metadataPattern = Regex("""<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["'][^>]*>""", RegexOption.IGNORE_CASE)
    val reverseMetadataPattern = Regex("""<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*>""", RegexOption.IGNORE_CASE)
    candidates += metadataPattern.findAll(html).map { it.groupValues[1] }.toList()
    candidates += reverseMetadataPattern.findAll(html).map { it.groupValues[1] }.toList()

    val directPattern = Regex(
      """https?://(?:[^"'<>\s]+\.)?(?:pbs\.twimg\.com|douyin(?:pic|static)\.com|iesdouyin\.com|hdslb\.com|ytimg\.com)[^"'<>\s]+""",
      RegexOption.IGNORE_CASE,
    )
    candidates += directPattern.findAll(html).map { it.value }.toList()

    return candidates
      .asSequence()
      .map { decodeUrl(it, pageUrl) }
      .filter { isAllowedImageUrl(it, platform) }
      .map { it.trimEnd(')', ']', '}', '>', ',', '，', '。', '.', ';', '；') }
      .distinct()
      .take(MAX_IMAGE_COUNT)
      .toList()
  }

  private fun readNetworkSettings(): NetworkSettings {
    val preferences = context?.getSharedPreferences(SETTINGS_PREFERENCES, Context.MODE_PRIVATE)
    return NetworkSettings(
      useSystemVpn = preferences?.getBoolean(USE_SYSTEM_VPN_KEY, true) ?: true,
      proxyEnabled = preferences?.getBoolean(PROXY_ENABLED_KEY, false) ?: false,
      proxyUrl = preferences?.getString(PROXY_URL_KEY, "") ?: "",
    )
  }

  private fun applyNetworkRoute(settings: NetworkSettings) {
    val connectivity = context?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
    if (settings.useSystemVpn) {
      connectivity.bindProcessToNetwork(null)
      return
    }

    val directNetwork = connectivity.allNetworks.firstOrNull { network ->
      val capabilities = connectivity.getNetworkCapabilities(network)
      capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
        capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN) &&
        capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_RESTRICTED)
    }
    connectivity.bindProcessToNetwork(directNetwork)
  }

  private fun normalizeProxyUrl(value: String): String {
    val trimmed = value.trim()
    return if (trimmed.contains("://")) trimmed else "http://$trimmed"
  }

  private fun parseConfiguredProxy(settings: NetworkSettings): ParsedProxy? {
    if (!settings.proxyEnabled) return null
    if (settings.proxyUrl.isBlank()) {
      throw IllegalArgumentException("已开启代理，请先填写代理地址")
    }

    val normalized = normalizeProxyUrl(settings.proxyUrl)
    val uri = runCatching { URI(normalized) }.getOrNull()
      ?: throw IllegalArgumentException("代理地址格式无效")
    val scheme = uri.scheme?.lowercase()
      ?: throw IllegalArgumentException("代理地址缺少协议，例如 http://")
    val host = uri.host?.takeIf { it.isNotBlank() }
      ?: throw IllegalArgumentException("代理地址缺少主机名")
    val proxyType = when (scheme) {
      "http", "https" -> Proxy.Type.HTTP
      "socks", "socks4", "socks5", "socks5h" -> Proxy.Type.SOCKS
      else -> throw IllegalArgumentException("暂不支持 $scheme 代理，请使用 http:// 或 socks5://")
    }
    val port = if (uri.port > 0) {
      uri.port
    } else {
      when (proxyType) {
        Proxy.Type.HTTP -> 8080
        Proxy.Type.SOCKS -> 1080
        else -> 8080
      }
    }
    if (port !in 1..65535) throw IllegalArgumentException("代理端口无效")

    val authorization = uri.rawUserInfo?.let { userInfo ->
      Base64.encodeToString(userInfo.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
    }
    return ParsedProxy(Proxy(proxyType, InetSocketAddress(host, port)), authorization)
  }

  private fun validateProxySettings(settings: NetworkSettings) {
    parseConfiguredProxy(settings)
  }

  private fun openConnection(
    url: String,
    followRedirects: Boolean = true,
    userAgent: String = DEFAULT_USER_AGENT,
    accept: String = DEFAULT_ACCEPT,
  ): HttpURLConnection {
    val parsedProxy = parseConfiguredProxy(readNetworkSettings())
    val connection = if (parsedProxy == null) {
      URL(url).openConnection()
    } else {
      URL(url).openConnection(parsedProxy.proxy)
    } as? HttpURLConnection
      ?: throw IllegalStateException("不支持的网络链接")
    connection.instanceFollowRedirects = followRedirects
    connection.useCaches = false
    connection.connectTimeout = 15_000
    connection.readTimeout = 30_000
    connection.setRequestProperty("User-Agent", userAgent)
    connection.setRequestProperty("Accept", accept)
    parsedProxy?.proxyAuthorization?.let { authorization ->
      connection.setRequestProperty("Proxy-Authorization", "Basic $authorization")
    }
    return connection
  }

  private fun decodeUrl(raw: String, baseUrl: String): String {
    var value = raw
      .replace("\\/", "/")
      .replace("\\u002F", "/", ignoreCase = true)
      .replace("\\u0026", "&", ignoreCase = true)
      .replace("&amp;", "&", ignoreCase = true)
      .trim()
    if (value.startsWith("//")) value = "https:$value"
    if (value.startsWith("/")) {
      val base = URL(baseUrl)
      value = "${base.protocol}://${base.authority}$value"
    }
    return value
  }

  private fun isDirectImageUrl(url: String): Boolean {
    val uri = Uri.parse(url)
    val pathExtension = uri.path?.substringAfterLast('.', "")?.lowercase()
    val queryExtension = uri.getQueryParameter("format")?.lowercase()
    val host = uri.host?.lowercase().orEmpty()
    val likelyImageHost = host == "pbs.twimg.com" ||
      host.endsWith(".twimg.com") ||
      host.endsWith("douyinpic.com") ||
      host.endsWith("hdslb.com") ||
      host.endsWith("ytimg.com")
    return pathExtension in IMAGE_EXTENSIONS || queryExtension in IMAGE_EXTENSIONS ||
      (likelyImageHost && uri.path?.contains("/media/", ignoreCase = true) == true)
  }

  private fun imageExtension(url: String, contentType: String?): String {
    val queryExtension = Uri.parse(url).getQueryParameter("format")?.lowercase()
    if (queryExtension in IMAGE_EXTENSIONS) return queryExtension!!
    val pathExtension = Uri.parse(url).path?.substringAfterLast('.', "")?.lowercase()
    if (pathExtension in IMAGE_EXTENSIONS) return pathExtension!!
    return when (contentType) {
      "image/jpeg" -> "jpg"
      "image/png" -> "png"
      "image/webp" -> "webp"
      "image/gif" -> "gif"
      "image/avif" -> "avif"
      else -> "jpg"
    }
  }

  private fun isAllowedImageUrl(url: String, platform: String): Boolean {
    return runCatching {
      val host = URL(url).host.lowercase()
      when (platform) {
        "x" -> host == "pbs.twimg.com" || host.endsWith(".twimg.com")
        "douyin" -> host.endsWith("douyinpic.com") || host.endsWith("iesdouyin.com") || host.endsWith("douyinstatic.com")
        "bilibili" -> host.endsWith("hdslb.com") || host.endsWith("bilibili.com")
        "youtube" -> host.endsWith("ytimg.com") || host.endsWith("youtube.com")
        else -> false
      }
    }.getOrDefault(false)
  }

  private fun safeFilePart(value: String): String {
    return value.replace(Regex("[^a-zA-Z0-9._-]+"), "_").trim('_').take(60).ifBlank { "image" }
  }

  private fun ensureInitialized() {
    if (initialized) return
    synchronized(this) {
      if (initialized) return
      val appContext = context ?: throw IllegalStateException("Application context unavailable")
      val youtubeDL = YoutubeDL.getInstance()
      youtubeDL.init(appContext)
      FFmpeg.getInstance().init(appContext)

      // Platform extractors, especially X/Twitter, change more often than the
      // Android wrapper. Keep the persisted yt-dlp binary current when the
      // device is online, while retaining the bundled version for offline use.
      if (!ytdlpUpdateAttempted) {
        ytdlpUpdateAttempted = true
        runCatching {
          youtubeDL.updateYoutubeDL(appContext, YoutubeDL.UpdateChannel.STABLE)
        }
      }
      initialized = true
    }
  }

  private fun findOutputFiles(stdout: String, startedAt: Long, includeThumbnail: Boolean): List<File> {
    val fromStdout = stdout.lineSequence()
      .map { it.trim().trim('"') }
      .map { File(it) }
      .filter { it.exists() && it.isFile }
      .toList()
    val primary = fromStdout.lastOrNull { it.extension.lowercase() in setOf("mp4", "mkv", "webm", "mov") }
      ?: fromStdout.lastOrNull()

    val extraImages = if (includeThumbnail) {
      downloadDirectory.listFiles()
        ?.filter { it.isFile && it.lastModified() >= startedAt - 2_000 }
        ?.filter { it.extension.lowercase() in setOf("jpg", "jpeg", "png", "webp", "avif") }
        .orEmpty()
    } else {
      emptyList()
    }

    return (listOfNotNull(primary) + extraImages)
      .distinctBy { it.absolutePath }
  }

  private fun publishToDownloads(file: File): Uri {
    val appContext = context ?: throw IllegalStateException("Application context unavailable")
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
      put(MediaStore.MediaColumns.MIME_TYPE, mimeType(file))
      put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$DOWNLOAD_FOLDER")
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }

    val resolver = appContext.contentResolver
    val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
      ?: throw IllegalStateException("无法创建公共下载文件")

    try {
      resolver.openOutputStream(uri)?.use { output ->
        file.inputStream().use { input -> input.copyTo(output) }
      } ?: throw IllegalStateException("无法打开公共下载文件")

      resolver.update(
        uri,
        ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
        null,
        null,
      )
      file.delete()
      return uri
    } catch (error: Throwable) {
      resolver.delete(uri, null, null)
      throw error
    }
  }

  private fun mimeType(file: File): String {
    return when (file.extension.lowercase()) {
      "mp4" -> "video/mp4"
      "mkv" -> "video/x-matroska"
      "webm" -> "video/webm"
      "mov" -> "video/quicktime"
      "jpg", "jpeg" -> "image/jpeg"
      "png" -> "image/png"
      "webp" -> "image/webp"
      "gif" -> "image/gif"
      "avif" -> "image/avif"
      else -> "application/octet-stream"
    }
  }

  private fun updateTask(taskId: String, update: (TaskRecord) -> Unit) {
    val snapshot = synchronized(lock) {
      tasks[taskId]?.let {
        update(it)
        it.updatedAt = System.currentTimeMillis()
        persistTasksLocked()
        it.toMap()
      }
    }
    if (snapshot != null) {
      sendEvent("onTaskChanged", mapOf("task" to snapshot))
    }
  }

  private fun emitTask(task: TaskRecord) {
    sendEvent("onTaskChanged", mapOf("task" to task.toMap()))
  }

  private fun loadTasks() {
    val appContext = context ?: return
    val raw = appContext.getSharedPreferences(TASKS_PREFERENCES, Context.MODE_PRIVATE)
      .getString(TASKS_KEY, null) ?: return

    runCatching {
      val array = JSONArray(raw)
      synchronized(lock) {
        for (index in 0 until array.length()) {
          val item = array.getJSONObject(index)
          val task = TaskRecord(
            id = item.getString("id"),
            url = item.getString("url"),
            platform = item.optString("platform", "youtube"),
            maxHeight = item.optInt("maxHeight", 1080),
            includeThumbnail = item.optBoolean("includeThumbnail", false),
            title = item.optString("title").takeIf { it.isNotBlank() },
            status = item.optString("status", "queued"),
            progress = item.optDouble("progress", 0.0),
            mediaCompleted = item.optInt("mediaCompleted", 0),
            mediaTotal = item.optInt("mediaTotal", 0),
            outputUri = item.optString("outputUri").takeIf { it.isNotBlank() },
            outputUris = item.optJSONArray("outputUris")?.let { outputArray ->
              List(outputArray.length()) { index -> outputArray.optString(index) }
                .filter { it.isNotBlank() }
            } ?: item.optString("outputUri").takeIf { it.isNotBlank() }?.let(::listOf).orEmpty(),
            errorCode = item.optString("errorCode").takeIf { it.isNotBlank() },
            errorMessage = item.optString("errorMessage").takeIf { it.isNotBlank() },
            createdAt = item.optLong("createdAt", System.currentTimeMillis()),
            updatedAt = item.optLong("updatedAt", System.currentTimeMillis()),
          )
          tasks[task.id] = task
        }
      }
    }
  }

  private fun persistTasksLocked() {
    val appContext = context ?: return
    val array = JSONArray()
    tasks.values.take(100).forEach { array.put(it.toJson()) }
    appContext.getSharedPreferences(TASKS_PREFERENCES, Context.MODE_PRIVATE)
      .edit()
      .putString(TASKS_KEY, array.toString())
      .apply()
  }
}
