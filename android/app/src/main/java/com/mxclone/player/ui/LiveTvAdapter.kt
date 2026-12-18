package com.mxclone.player.ui

import android.content.res.ColorStateList
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.util.LruCache
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.core.widget.ImageViewCompat
import androidx.recyclerview.widget.RecyclerView
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.LiveTvChannel
import com.mxclone.player.data.LiveTvRepository
import com.mxclone.player.databinding.ItemLiveChannelBinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

class LiveTvAdapter(
    private val onChannelClick: (LiveTvChannel) -> Unit,
    private val onFavoriteToggle: (LiveTvChannel) -> Unit
) : RecyclerView.Adapter<LiveTvAdapter.ViewHolder>() {

    private var channels: List<LiveTvChannel> = emptyList()
    private val adapterScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val logoCache = LruCache<String, Bitmap>(100)

    fun submitChannels(items: List<LiveTvChannel>) {
        channels = items
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
        val binding = ItemLiveChannelBinding.inflate(LayoutInflater.from(parent.context), parent, false)
        return ViewHolder(binding)
    }

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        holder.bind(channels[position])
    }

    override fun getItemCount(): Int = channels.size

    inner class ViewHolder(private val binding: ItemLiveChannelBinding) :
        RecyclerView.ViewHolder(binding.root) {

        private var logoJob: Job? = null
        private var boundLogoUrl: String? = null

        fun bind(channel: LiveTvChannel) {
            logoJob?.cancel()
            val ctx = binding.root.context

            binding.tvChannelName.text = channel.name
            val isFhd = LiveTvRepository.isFullHdQuality(channel.quality)
            val isHd = LiveTvRepository.isHdOrBetterQuality(channel.quality)
            val qualityBadge = when {
                channel.quality.equals("1080p", ignoreCase = true) -> "1080p"
                channel.quality.equals("2160p", ignoreCase = true) ||
                    channel.quality.equals("4K", ignoreCase = true) -> "4K"
                !channel.quality.isNullOrBlank() -> channel.quality
                else -> "LIVE"
            }
            val qualityMeta = when {
                channel.quality.equals("1080p", ignoreCase = true) -> " · 1080p FHD"
                channel.quality.equals("2160p", ignoreCase = true) ||
                    channel.quality.equals("4K", ignoreCase = true) -> " · 4K UHD"
                !channel.quality.isNullOrBlank() -> " · ${channel.quality}"
                else -> ""
            }
            val formatLabel = when (channel.format) {
                "dash" -> if (channel.clearKey != null) "DASH Key" else "DASH"
                "hls" -> "HLS"
                else -> "LIVE"
            }
            val langText = if (channel.language.isNotBlank() &&
                !channel.language.equals("India", ignoreCase = true) &&
                !channel.language.equals("Tamil", ignoreCase = true)
            ) {
                " · ${channel.language}"
            } else {
                ""
            }
            val sourceText = channel.sourceLabel?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""
            binding.tvChannelMeta.text = "${channel.group}$langText$qualityMeta · $formatLabel$sourceText"
            binding.tvLiveBadge.text = qualityBadge
            binding.tvLiveBadge.setTextColor(
                when {
                    isFhd -> Color.parseColor("#34D399")
                    isHd -> Color.parseColor("#22D3EE")
                    else -> Color.parseColor("#FBBF24")
                }
            )

            val initials = channel.name
                .split(Regex("\\s+"))
                .filter { it.isNotBlank() }
                .take(2)
                .joinToString("") { it.first().uppercaseChar().toString() }
                .ifBlank { "TV" }
            binding.tvChannelInitials.text = initials

            val isFav = AppPreferences.isLiveTvFavorite(ctx, channel.id)
            binding.btnChannelFavorite.setImageResource(
                if (isFav) R.drawable.ic_star else R.drawable.ic_star_outline
            )
            ImageViewCompat.setImageTintList(
                binding.btnChannelFavorite,
                ColorStateList.valueOf(
                    ContextCompat.getColor(
                        ctx,
                        if (isFav) R.color.mx_amber else R.color.mx_text_muted
                    )
                )
            )

            binding.btnChannelFavorite.setOnClickListener { onFavoriteToggle(channel) }
            binding.root.setOnClickListener { onChannelClick(channel) }

            val logoUrl = channel.logoUrl
            boundLogoUrl = logoUrl
            binding.ivChannelLogo.setImageBitmap(null)
            binding.ivChannelLogo.visibility = View.GONE
            binding.fallbackContainer.visibility = View.VISIBLE

            if (!logoUrl.isNullOrBlank()) {
                val cached = logoCache.get(logoUrl)
                if (cached != null) {
                    binding.ivChannelLogo.setImageBitmap(cached)
                    binding.ivChannelLogo.visibility = View.VISIBLE
                    binding.fallbackContainer.visibility = View.GONE
                } else {
                    logoJob = adapterScope.launch {
                        val bmp = withContext(Dispatchers.IO) { downloadLogoBitmap(logoUrl) }
                        if (bmp != null) {
                            logoCache.put(logoUrl, bmp)
                            if (boundLogoUrl == logoUrl) {
                                binding.ivChannelLogo.setImageBitmap(bmp)
                                binding.ivChannelLogo.visibility = View.VISIBLE
                                binding.fallbackContainer.visibility = View.GONE
                            }
                        }
                    }
                }
            }
        }

        private fun downloadLogoBitmap(urlStr: String): Bitmap? {
            return try {
                val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5_000
                    readTimeout = 6_000
                    instanceFollowRedirects = true
                    setRequestProperty("User-Agent", "MXStudioPlayer/1.2")
                }
                try {
                    if (conn.responseCode !in 200..299) return null
                    val bytes = conn.inputStream.use { it.readBytes() }
                    if (bytes.isEmpty() || bytes.size > 2_000_000) return null
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                    var sample = 1
                    val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
                    while (maxDim / sample > 220) {
                        sample *= 2
                    }
                    val opts = BitmapFactory.Options().apply { inSampleSize = sample }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
                } finally {
                    conn.disconnect()
                }
            } catch (_: Exception) {
                null
            }
        }
    }
}
