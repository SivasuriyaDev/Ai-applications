package com.mxclone.player.movies

import android.graphics.Color
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import coil.ImageLoader
import coil.dispose
import coil.load
import com.mxclone.player.R
import com.mxclone.player.databinding.MoviesItemCategoryRowBinding
import com.mxclone.player.databinding.MoviesItemEpisodeBinding
import com.mxclone.player.databinding.MoviesItemPosterBinding
import com.mxclone.player.databinding.MoviesItemStreamBinding
import com.mxclone.player.databinding.MoviesItemTrailerBinding

class MoviesPosterAdapter(
    private val imageLoader: ImageLoader,
    private val isContinueWatching: Boolean = false,
    private val gridMode: Boolean = false,
    private val onMovieClick: (MovieCatalogItem) -> Unit
) : RecyclerView.Adapter<MoviesPosterAdapter.PosterVH>() {

    private val items = ArrayList<MovieCatalogItem>()

    fun submitList(newItems: List<MovieCatalogItem>) {
        items.clear()
        items.addAll(newItems)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): PosterVH {
        val binding = MoviesItemPosterBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        if (gridMode) {
            val density = parent.context.resources.displayMetrics.density
            val hMargin = (4f * density).toInt()
            val bMargin = (14f * density).toInt()
            val lp = RecyclerView.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                setMargins(hMargin, 0, hMargin, bMargin)
            }
            binding.root.layoutParams = lp
            binding.posterCardFrame.layoutParams = binding.posterCardFrame.layoutParams.apply {
                width = ViewGroup.LayoutParams.MATCH_PARENT
            }
        }
        return PosterVH(binding)
    }

    override fun onBindViewHolder(holder: PosterVH, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class PosterVH(
        private val binding: MoviesItemPosterBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(item: MovieCatalogItem) {
            binding.tvMovieTitle.text = item.name

            val yearText = item.releaseYear?.trim().orEmpty()
            val ratingText = item.imdbRating?.trim()?.takeIf { it.isNotEmpty() && it != "0" && it != "0.0" }
            if (isContinueWatching && item.progressPercent > 0) {
                binding.tvMovieYear.text = if (yearText.isNotEmpty()) {
                    "$yearText · ${item.progressPercent}% watched"
                } else {
                    "${item.progressPercent}% watched"
                }
            } else {
                val cleanSource = item.catalogSource
                    .replace("1TamilMV · ", "")
                    .replace("MediaFusion · ", "")
                    .replace(" · Tamil / Multi", "")
                val metaParts = listOfNotNull(
                    yearText.takeIf { it.isNotEmpty() },
                    ratingText?.let { "★ $it" },
                    cleanSource.takeIf { it.isNotBlank() }
                )
                binding.tvMovieYear.text = if (metaParts.isNotEmpty()) {
                    metaParts.joinToString(" · ")
                } else {
                    "Tamil Audio"
                }
            }

            // Top-left audio language pill (TAMIL vs TAM+3 Multi-Audio)
            val audioLabel = item.audioBadge?.takeIf { it.isNotBlank() }
                ?: if (item.isMultiAudio) "TAM+MULTI" else "TAMIL"
            binding.tvPosterAudioBadge.text = audioLabel
            if (item.isMultiAudio) {
                binding.tvPosterAudioBadge.setBackgroundColor(Color.parseColor("#D90E7490"))
                binding.tvPosterAudioBadge.setTextColor(Color.parseColor("#CFFAFE"))
            } else {
                binding.tvPosterAudioBadge.setBackgroundColor(Color.parseColor("#D9064E3B"))
                binding.tvPosterAudioBadge.setTextColor(Color.parseColor("#A7F3D0"))
            }

            if (isContinueWatching && item.progressPercent > 0) {
                binding.tvPosterTrailerBadge.visibility = View.GONE
                binding.pbContinueProgress.visibility = View.VISIBLE
                binding.pbContinueProgress.progress = item.progressPercent.coerceIn(1, 100)
                binding.tvPosterBadge.visibility = View.VISIBLE
                binding.tvPosterBadge.text = "RESUME"
                binding.tvPosterBadge.setTextColor(Color.parseColor("#22D3EE"))
            } else {
                binding.tvPosterTrailerBadge.visibility = View.VISIBLE
                binding.pbContinueProgress.visibility = View.GONE
                val qBadge = item.qualityBadge?.takeIf { it.isNotBlank() }
                when {
                    qBadge != null -> {
                        binding.tvPosterBadge.visibility = View.VISIBLE
                        binding.tvPosterBadge.text = qBadge
                        binding.tvPosterBadge.setTextColor(Color.parseColor("#FBBF24"))
                    }
                    ratingText != null -> {
                        binding.tvPosterBadge.visibility = View.VISIBLE
                        binding.tvPosterBadge.text = "★ $ratingText"
                        binding.tvPosterBadge.setTextColor(Color.parseColor("#FBBF24"))
                    }
                    else -> {
                        binding.tvPosterBadge.visibility = View.GONE
                    }
                }
            }

            val imageUrl = item.posterUrl ?: item.backgroundUrl
            binding.ivMoviePoster.dispose()
            binding.ivMoviePoster.setImageDrawable(null)
            if (!imageUrl.isNullOrBlank()) {
                binding.ivMoviePoster.load(imageUrl, imageLoader) {
                    crossfade(true)
                    listener(onError = { _, _ ->
                        binding.ivMoviePoster.setImageDrawable(null)
                    })
                }
            }

            binding.root.setOnClickListener {
                onMovieClick(item)
            }
        }
    }
}

class MoviesCategoryAdapter(
    private val imageLoader: ImageLoader,
    private val onMovieClick: (MovieCatalogItem) -> Unit,
    private val onCategorySeeAll: (MovieCategorySection) -> Unit
) : RecyclerView.Adapter<MoviesCategoryAdapter.CategoryVH>() {

    private val sections = ArrayList<MovieCategorySection>()
    private val sharedPool = RecyclerView.RecycledViewPool()

    fun submitSections(newSections: List<MovieCategorySection>) {
        sections.clear()
        sections.addAll(newSections)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): CategoryVH {
        val binding = MoviesItemCategoryRowBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        return CategoryVH(binding)
    }

    override fun onBindViewHolder(holder: CategoryVH, position: Int) {
        holder.bind(sections[position])
    }

    override fun getItemCount(): Int = sections.size

    inner class CategoryVH(
        private val binding: MoviesItemCategoryRowBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        private var boundAdapter: MoviesPosterAdapter? = null
        private var boundIsContinue: Boolean? = null

        init {
            binding.rvCategoryPosters.layoutManager = LinearLayoutManager(
                binding.root.context,
                LinearLayoutManager.HORIZONTAL,
                false
            )
            binding.rvCategoryPosters.setRecycledViewPool(sharedPool)
            binding.rvCategoryPosters.isNestedScrollingEnabled = false
        }

        fun bind(section: MovieCategorySection) {
            binding.tvCategoryTitle.text = section.title
            binding.tvCategorySubtitle.text = section.subtitle.orEmpty()
            binding.tvCategorySubtitle.visibility =
                if (section.subtitle.isNullOrBlank()) View.GONE else View.VISIBLE

            binding.btnCategoryViewAll.text = "All (${section.movies.size}) ❯"
            binding.layoutCategoryHeader.setOnClickListener { onCategorySeeAll(section) }
            binding.btnCategoryViewAll.setOnClickListener { onCategorySeeAll(section) }

            val adapter = if (boundAdapter != null && boundIsContinue == section.isContinueWatching) {
                boundAdapter!!
            } else {
                MoviesPosterAdapter(
                    imageLoader = imageLoader,
                    isContinueWatching = section.isContinueWatching,
                    gridMode = false,
                    onMovieClick = onMovieClick
                ).also {
                    boundAdapter = it
                    boundIsContinue = section.isContinueWatching
                    binding.rvCategoryPosters.adapter = it
                }
            }
            adapter.submitList(section.movies)
        }
    }
}

class MoviesStreamAdapter(
    private val onStreamDownloadClick: ((MovieStreamOption) -> Unit)? = null,
    private val onStreamClick: (MovieStreamOption) -> Unit
) : RecyclerView.Adapter<MoviesStreamAdapter.StreamVH>() {

    private val items = ArrayList<MovieStreamOption>()

    fun submitList(newItems: List<MovieStreamOption>) {
        items.clear()
        items.addAll(newItems)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): StreamVH {
        val binding = MoviesItemStreamBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        return StreamVH(binding)
    }

    override fun onBindViewHolder(holder: StreamVH, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class StreamVH(
        private val binding: MoviesItemStreamBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(stream: MovieStreamOption) {
            binding.tvStreamQuality.text = stream.qualityLabel
            val qColor = when (stream.qualityLabel) {
                "4K", "1440p" -> "#FBBF24"
                "1080p", "HD" -> "#34D399"
                "720p" -> "#22D3EE"
                else -> "#CBD5E1"
            }
            binding.tvStreamQuality.setTextColor(Color.parseColor(qColor))

            binding.tvStreamTitle.text = stream.displayTitle

            val langDisplay = if (stream.audioLanguages.isNotEmpty()) {
                stream.audioLanguages.joinToString(" + ")
            } else {
                stream.audioLabel
            }
            binding.tvStreamAudioBadge.text = if (stream.isMultiAudio) {
                "$langDisplay · Multi-Audio"
            } else {
                langDisplay
            }
            if (stream.isMultiAudio) {
                binding.tvStreamAudioBadge.setBackgroundColor(Color.parseColor("#D90E7490"))
                binding.tvStreamAudioBadge.setTextColor(Color.parseColor("#CFFAFE"))
            } else if (stream.isTamilOrDual) {
                binding.tvStreamAudioBadge.setBackgroundColor(Color.parseColor("#D9064E3B"))
                binding.tvStreamAudioBadge.setTextColor(Color.parseColor("#A7F3D0"))
            } else {
                binding.tvStreamAudioBadge.setBackgroundColor(Color.parseColor("#CC1E293B"))
                binding.tvStreamAudioBadge.setTextColor(Color.parseColor("#CBD5E1"))
            }

            binding.tvStreamFastBadge.visibility =
                if (stream.isFastRecommended) View.VISIBLE else View.GONE

            val parts = ArrayList<String>(4)
            if (!stream.sizeLabel.isNullOrBlank()) {
                parts.add(stream.sizeLabel)
            }
            if (stream.isTorrent) {
                parts.add("Peers: ${stream.seeders}")
            } else if (!stream.pendingResolveUrl.isNullOrBlank() &&
                stream.sourceAddon.contains("isaiDub", ignoreCase = true)
            ) {
                parts.add("Direct MP4")
            } else {
                parts.add("Direct")
            }
            if (stream.providerName.isNotBlank() &&
                !stream.providerName.equals(stream.sourceAddon, ignoreCase = true)
            ) {
                parts.add(stream.providerName)
            }
            parts.add(stream.sourceAddon)

            binding.tvStreamMeta.text = parts.joinToString(" · ")
            val isDownloadable = onStreamDownloadClick != null &&
                (!stream.directUrl.isNullOrBlank() ||
                    !stream.pendingResolveUrl.isNullOrBlank() ||
                    !stream.infoHash.isNullOrBlank())
            binding.btnStreamDownload.visibility = if (isDownloadable) View.VISIBLE else View.GONE
            binding.btnStreamDownload.setColorFilter(
                Color.parseColor(if (stream.isTorrent) "#22D3EE" else "#34D399")
            )
            binding.btnStreamDownload.setOnClickListener {
                onStreamDownloadClick?.invoke(stream)
            }
            binding.root.setOnClickListener {
                onStreamClick(stream)
            }
        }
    }
}

class MoviesEpisodeAdapter(
    private val onEpisodeDownloadClick: ((SeriesEpisodeOption) -> Unit)? = null,
    private val onEpisodeClick: (SeriesEpisodeOption) -> Unit
) : RecyclerView.Adapter<MoviesEpisodeAdapter.EpisodeVH>() {

    private val items = ArrayList<SeriesEpisodeOption>()

    fun submitList(newItems: List<SeriesEpisodeOption>) {
        items.clear()
        items.addAll(newItems)
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): EpisodeVH {
        val binding = MoviesItemEpisodeBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        return EpisodeVH(binding)
    }

    override fun onBindViewHolder(holder: EpisodeVH, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class EpisodeVH(
        private val binding: MoviesItemEpisodeBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(ep: SeriesEpisodeOption) {
            binding.tvEpBadgeTop.text = "S${ep.season}"
            binding.tvEpNumber.text = ep.episode.toString().padStart(2, '0')
            val qColor = when (ep.qualityLabel) {
                "4K", "1440p" -> "#FBBF24"
                "1080p", "HD" -> "#34D399"
                "720p" -> "#22D3EE"
                else -> "#CBD5E1"
            }
            binding.tvEpNumber.setTextColor(Color.parseColor(qColor))

            val rawEpTitle = ep.title.trim()
            val redundantTitle = rawEpTitle.isBlank() ||
                rawEpTitle.equals(ep.label, ignoreCase = true) ||
                Regex("""^(?:S\d{1,2}\s*E\d{1,3}|Episode\s*\d{1,3}|EP\s*\d{1,3})$""", RegexOption.IGNORE_CASE)
                    .matches(rawEpTitle)
            binding.tvEpTitle.text = if (!redundantTitle) {
                "${ep.label} · $rawEpTitle"
            } else {
                ep.label
            }

            binding.tvEpQuality.text = ep.qualityLabel
            binding.tvEpAudio.text = ep.audioLabel

            val srcLower = ep.sourceAddon.orEmpty().lowercase(java.util.Locale.US)
            val sourceTag = when {
                srcLower.contains("netmirror") -> "NetMirror"
                srcLower.contains("moviesda") -> "Moviesda"
                srcLower.contains("isaidub") -> "isaiDub"
                srcLower.contains("1tamilmv") -> "1TamilMV"
                ep.resolveOnPlay -> "Auto"
                else -> "Direct"
            }
            val metaParts = ArrayList<String>(4)
            metaParts.add("S${ep.season}E${ep.episode.toString().padStart(2, '0')}")
            ep.sizeLabel?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            metaParts.add(sourceTag)
            binding.tvEpMeta.text = metaParts.joinToString(" · ")

            val canDownload = onEpisodeDownloadClick != null
            binding.btnEpisodeDownload.visibility = if (canDownload) View.VISIBLE else View.GONE
            binding.btnEpisodeDownload.setOnClickListener {
                onEpisodeDownloadClick?.invoke(ep)
            }

            binding.root.setOnClickListener {
                onEpisodeClick(ep)
            }
        }
    }
}

class MoviesTrailerAdapter(
    private val imageLoader: ImageLoader,
    private val onTrailerClick: (MovieTrailerItem) -> Unit
) : RecyclerView.Adapter<MoviesTrailerAdapter.TrailerVH>() {

    private val items = ArrayList<MovieTrailerItem>()
    private var selectedYtId: String? = null

    fun submitList(newItems: List<MovieTrailerItem>, activeYtId: String?) {
        items.clear()
        items.addAll(newItems)
        selectedYtId = activeYtId
        notifyDataSetChanged()
    }

    fun setSelectedYtId(ytId: String?) {
        if (selectedYtId == ytId) return
        selectedYtId = ytId
        notifyDataSetChanged()
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): TrailerVH {
        val binding = MoviesItemTrailerBinding.inflate(
            LayoutInflater.from(parent.context),
            parent,
            false
        )
        return TrailerVH(binding)
    }

    override fun onBindViewHolder(holder: TrailerVH, position: Int) {
        holder.bind(items[position])
    }

    override fun getItemCount(): Int = items.size

    inner class TrailerVH(
        private val binding: MoviesItemTrailerBinding
    ) : RecyclerView.ViewHolder(binding.root) {

        fun bind(item: MovieTrailerItem) {
            val isSelected = item.ytId == selectedYtId
            binding.trailerItemRoot.setBackgroundResource(
                if (isSelected) R.drawable.movies_bg_trailer_selected else R.drawable.movies_bg_trailer_card
            )
            binding.tvTrailerType.text = item.type.uppercase()
            binding.tvTrailerTitle.text = item.title

            if (!item.duration.isNullOrBlank()) {
                binding.tvTrailerDuration.visibility = View.VISIBLE
                binding.tvTrailerDuration.text = item.duration
            } else {
                binding.tvTrailerDuration.visibility = View.GONE
            }

            binding.ivTrailerThumb.dispose()
            binding.ivTrailerThumb.load(item.thumbnailUrl, imageLoader) {
                crossfade(true)
                error(R.drawable.movies_bg_poster_placeholder)
            }

            binding.root.setOnClickListener {
                onTrailerClick(item)
            }
        }
    }
}
