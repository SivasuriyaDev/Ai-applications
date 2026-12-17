package com.mxclone.player.ui

import android.content.res.ColorStateList
import android.graphics.Color
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.core.content.ContextCompat
import androidx.core.widget.ImageViewCompat
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import coil.ImageLoader
import coil.dispose
import coil.load
import com.mxclone.player.R
import com.mxclone.player.data.AppPreferences
import com.mxclone.player.data.LiveTvChannel
import com.mxclone.player.data.LiveTvRepository
import com.mxclone.player.databinding.ItemLiveOttCategoryRowBinding
import com.mxclone.player.databinding.ItemLiveOttPosterBinding

data class LiveTvOttSection(
    val key: String,
    val title: String,
    val subtitle: String,
    val channels: List<LiveTvChannel>
)

class LiveTvOttPosterAdapter(
    private val imageLoader: ImageLoader,
    private val gridMode: Boolean = false,
    private val onChannelClick: (LiveTvChannel) -> Unit,
    private val onFavoriteToggle: (LiveTvChannel) -> Unit
) : RecyclerView.Adapter<LiveTvOttPosterAdapter.PosterVH>() {

    private val items = ArrayList<LiveTvChannel>()

    fun submitList(newItems: List<LiveTvChannel>) {
        items.clear()
        items.addAll(newItems)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): PosterVH {
        val binding = ItemLiveOttPosterBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        if (gridMode) {
            val density = parent.context.resources.displayMetrics.density
            val hMargin = (4f * density).toInt()
            val bMargin = (14f * density).toInt()
            binding.root.layoutParams = RecyclerView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                setMargins(hMargin, 0, hMargin, bMargin)
            }
            binding.livePosterFrame.layoutParams = binding.livePosterFrame.layoutParams.apply {
                width = ViewGroup.LayoutParams.MATCH_PARENT
                height = (144f * density).toInt()
            }
        }
        return PosterVH(binding)
    }

    override fun onBindViewHolder(holder: PosterVH, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class PosterVH(
        private val binding: ItemLiveOttPosterBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(channel: LiveTvChannel) {
            val ctx = binding.root.context
            binding.tvLiveChannelTitle.text = channel.name

            val isFhd = LiveTvRepository.isFullHdQuality(channel.quality)
            val isHd = LiveTvRepository.isHdOrBetterQuality(channel.quality)
            val qualityBadge = when {
                channel.quality.equals("2160p", ignoreCase = true) ||
                    channel.quality.equals("4K", ignoreCase = true) -> "4K"
                channel.quality.equals("1080p", ignoreCase = true) -> "1080p"
                !channel.quality.isNullOrBlank() -> channel.quality
                else -> "LIVE"
            }
            binding.tvLiveQualityBadge.text = qualityBadge
            binding.tvLiveQualityBadge.setTextColor(
                when {
                    isFhd -> Color.parseColor("#34D399")
                    isHd -> Color.parseColor("#22D3EE")
                    else -> Color.parseColor("#FBBF24")
                }
            )

            val formatLabel = when (channel.format) {
                "dash" -> if (channel.clearKey != null) "DRM" else "DASH"
                "hls" -> "HLS"
                else -> "LIVE"
            }
            val srcShort = channel.sourceLabel?.takeIf { it.isNotBlank() } ?: formatLabel
            binding.tvLiveSourceBadge.text = formatLabel
            binding.tvLiveChannelMeta.text = "${channel.group} · $srcShort"

            val initials = channel.name
                .split(Regex("\\s+"))
                .filter { it.isNotBlank() }
                .take(2)
                .joinToString("") { it.first().uppercaseChar().toString() }
                .ifBlank { "TV" }
            binding.tvLiveInitials.text = initials

            val isFav = AppPreferences.isLiveTvFavorite(ctx, channel.id)
            binding.btnLivePosterFav.setImageResource(
                if (isFav) R.drawable.ic_star else R.drawable.ic_star_outline
            )
            ImageViewCompat.setImageTintList(
                binding.btnLivePosterFav,
                ColorStateList.valueOf(
                    if (isFav) {
                        ContextCompat.getColor(ctx, R.color.mx_amber)
                    } else {
                        Color.parseColor("#CBD5E1")
                    }
                )
            )
            binding.btnLivePosterFav.setOnClickListener { onFavoriteToggle(channel) }

            val logoUrl = channel.logoUrl?.takeIf { it.isNotBlank() }
            binding.ivLiveChannelLogo.dispose()
            binding.ivLiveChannelLogo.setImageDrawable(null)
            if (logoUrl != null) {
                binding.ivLiveChannelLogo.visibility = View.VISIBLE
                binding.liveFallbackContainer.visibility = View.VISIBLE
                binding.ivLiveChannelLogo.load(logoUrl, imageLoader) {
                    crossfade(true)
                    listener(
                        onSuccess = { _, _ ->
                            binding.liveFallbackContainer.visibility = View.GONE
                        },
                        onError = { _, _ ->
                            binding.ivLiveChannelLogo.visibility = View.GONE
                            binding.liveFallbackContainer.visibility = View.VISIBLE
                        }
                    )
                }
            } else {
                binding.ivLiveChannelLogo.visibility = View.GONE
                binding.liveFallbackContainer.visibility = View.VISIBLE
            }

            binding.root.setOnClickListener { onChannelClick(channel) }
        }
    }
}

class LiveTvOttCategoryAdapter(
    private val imageLoader: ImageLoader,
    private val onChannelClick: (LiveTvChannel) -> Unit,
    private val onFavoriteToggle: (LiveTvChannel) -> Unit,
    private val onCategorySeeAll: (LiveTvOttSection) -> Unit
) : RecyclerView.Adapter<LiveTvOttCategoryAdapter.CategoryVH>() {

    private val sections = ArrayList<LiveTvOttSection>()
    private val viewPool = RecyclerView.RecycledViewPool()

    fun submitSections(newSections: List<LiveTvOttSection>) {
        sections.clear()
        sections.addAll(newSections)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): CategoryVH {
        val binding = ItemLiveOttCategoryRowBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        binding.rvLiveCatPosters.apply {
            layoutManager = LinearLayoutManager(parent.context, LinearLayoutManager.HORIZONTAL, false)
            isNestedScrollingEnabled = false
            setRecycledViewPool(viewPool)
        }
        return CategoryVH(binding)
    }

    override fun onBindViewHolder(holder: CategoryVH, position: Int) {
        holder.bind(sections[position])
    }

    override fun getItemCount(): Int = sections.size

    inner class CategoryVH(
        private val binding: ItemLiveOttCategoryRowBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        private val posterAdapter = LiveTvOttPosterAdapter(
            imageLoader = imageLoader,
            gridMode = false,
            onChannelClick = onChannelClick,
            onFavoriteToggle = onFavoriteToggle
        )

        init {
            binding.rvLiveCatPosters.adapter = posterAdapter
        }

        fun bind(section: LiveTvOttSection) {
            binding.tvLiveCatTitle.text = section.title
            if (section.subtitle.isNotBlank()) {
                binding.tvLiveCatSubtitle.visibility = View.VISIBLE
                binding.tvLiveCatSubtitle.text = section.subtitle
            } else {
                binding.tvLiveCatSubtitle.visibility = View.GONE
            }
            binding.btnLiveCatSeeAll.text = "All (${section.channels.size}) ❯"
            posterAdapter.submitList(section.channels.take(28))

            val openGrid = View.OnClickListener { onCategorySeeAll(section) }
            binding.layoutLiveCatHeader.setOnClickListener(openGrid)
            binding.btnLiveCatSeeAll.setOnClickListener(openGrid)
        }
    }
}
