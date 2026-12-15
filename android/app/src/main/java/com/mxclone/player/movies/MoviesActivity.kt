package com.mxclone.player.movies

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.LinearLayoutManager
import coil.dispose
import coil.load
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.mxclone.player.R
import com.mxclone.player.databinding.MoviesActivityHomeBinding
import com.mxclone.player.databinding.MoviesBottomSheetDetailBinding
import com.mxclone.player.ui.PlayerActivity
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MoviesActivity : AppCompatActivity() {

    private lateinit var binding: MoviesActivityHomeBinding
    private lateinit var categoryAdapter: MoviesCategoryAdapter
    private lateinit var searchPosterAdapter: MoviesPosterAdapter
    private lateinit var expandedGridAdapter: MoviesPosterAdapter

    private val mainHandler = Handler(Looper.getMainLooper())
    private var pendingSearchRunnable: Runnable? = null
    private var searchJob: Job? = null
    private var homeLoadJob: Job? = null
    private var autoSyncJob: Job? = null

    private var remoteSections: List<MovieCategorySection> = emptyList()
    private var expandedSection: MovieCategorySection? = null

    private var activeCategoryFilter: String = "all" // "all" | "1tamilmv" | "hollywood" | "dubbed" | "webhd" | "predvd" | "classics" | "series"
    private var expandedSortMode: String = "latest" // "latest" | "year" | "alpha"
    private var tamilAudioOnly: Boolean = true

    // 1TamilMV 3-Category Auto-Sliding Showcase State
    private var activeSlideTab: String = "tamil" // "tamil" | "hollywood" | "dubbed"
    private var slideIndex: Int = 0
    private var currentSlideMovie: MovieCatalogItem? = null

    // Auto-update sync tracking
    private var lastTmvSignature: String = ""
    private var lastSyncedAtMs: Long = 0L
    private var isLaunchingPlayer: Boolean = false

    private val slideAutoRunnable = object : Runnable {
        override fun run() {
            if (expandedSection == null && binding.cardHeroBanner.visibility == View.VISIBLE) {
                val list = getSlideMoviesForTab(activeSlideTab)
                if (list.size > 1) {
                    slideIndex = (slideIndex + 1) % list.size
                    renderHeroBanner()
                }
            }
            mainHandler.postDelayed(this, SLIDE_INTERVAL_MS)
        }
    }

    private val autoSyncRunnable = object : Runnable {
        override fun run() {
            syncTamilMvUpdates(silent = false)
            mainHandler.postDelayed(this, AUTO_SYNC_INTERVAL_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = MoviesActivityHomeBinding.inflate(layoutInflater)
        setContentView(binding.root)

        // Keep dark OTT status/navigation bar styling independent of host app theme
        window.statusBarColor = Color.parseColor("#0B0F1A")
        window.navigationBarColor = Color.parseColor("#07090F")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        val imageLoader = MoviesNetworkClient.imageLoader(this)
        categoryAdapter = MoviesCategoryAdapter(
            imageLoader = imageLoader,
            onMovieClick = { movie -> showMovieDetailBottomSheet(movie) },
            onCategorySeeAll = { section -> openCategoryGrid(section) }
        )
        searchPosterAdapter = MoviesPosterAdapter(
            imageLoader = imageLoader,
            isContinueWatching = false,
            gridMode = false
        ) { movie ->
            showMovieDetailBottomSheet(movie)
        }
        expandedGridAdapter = MoviesPosterAdapter(
            imageLoader = imageLoader,
            isContinueWatching = false,
            gridMode = true
        ) { movie ->
            showMovieDetailBottomSheet(movie)
        }

        binding.rvMovieCategories.layoutManager = LinearLayoutManager(this)
        binding.rvMovieCategories.adapter = categoryAdapter
        binding.rvMovieCategories.isNestedScrollingEnabled = false

        binding.rvSearchResults.layoutManager =
            LinearLayoutManager(this, LinearLayoutManager.HORIZONTAL, false)
        binding.rvSearchResults.adapter = searchPosterAdapter
        binding.rvSearchResults.isNestedScrollingEnabled = false

        binding.rvExpandedGrid.layoutManager = GridLayoutManager(this, 3)
        binding.rvExpandedGrid.adapter = expandedGridAdapter

        binding.btnMoviesBack.setOnClickListener {
            if (expandedSection != null) {
                closeCategoryGrid()
            } else {
                finish()
            }
        }
        binding.btnMoviesRetry.setOnClickListener { loadMoviesHome(forceRefresh = true) }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (expandedSection != null) {
                    closeCategoryGrid()
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })

        setupCategoryFilterControls()
        setupHeroSlideControls()
        setupExpandedGridControls()
        setupSearchControls()
        loadMoviesHome(forceRefresh = false)
    }

    override fun onResume() {
        super.onResume()
        isLaunchingPlayer = false
        if (remoteSections.isNotEmpty()) {
            renderCombinedSections()
            if (System.currentTimeMillis() - lastSyncedAtMs > 45_000L) {
                syncTamilMvUpdates(silent = false)
            }
        }
        mainHandler.removeCallbacks(slideAutoRunnable)
        mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
        mainHandler.removeCallbacks(autoSyncRunnable)
        mainHandler.postDelayed(autoSyncRunnable, AUTO_SYNC_INTERVAL_MS)
    }

    override fun onPause() {
        mainHandler.removeCallbacks(slideAutoRunnable)
        mainHandler.removeCallbacks(autoSyncRunnable)
        super.onPause()
    }

    override fun onDestroy() {
        pendingSearchRunnable?.let { mainHandler.removeCallbacks(it) }
        mainHandler.removeCallbacks(slideAutoRunnable)
        mainHandler.removeCallbacks(autoSyncRunnable)
        searchJob?.cancel()
        homeLoadJob?.cancel()
        autoSyncJob?.cancel()
        super.onDestroy()
    }

    private fun setupCategoryFilterControls() {
        fun styleCatChip(chip: TextView, selected: Boolean) {
            chip.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            chip.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
        }

        fun refreshFilterChips() {
            styleCatChip(binding.chipCatAll, activeCategoryFilter == "all")
            styleCatChip(binding.chipCatTamilMv, activeCategoryFilter == "1tamilmv")
            styleCatChip(binding.chipCatHollywood, activeCategoryFilter == "hollywood")
            styleCatChip(binding.chipCatDubbed, activeCategoryFilter == "dubbed")
            styleCatChip(binding.chipCatDubbedSeries, activeCategoryFilter == "dubbed_series")
            styleCatChip(binding.chipCatWebHd, activeCategoryFilter == "webhd")
            styleCatChip(binding.chipCatPreDvd, activeCategoryFilter == "predvd")
            styleCatChip(binding.chipCatClassics, activeCategoryFilter == "classics")
            styleCatChip(binding.chipCatSeries, activeCategoryFilter == "series")
            styleCatChip(binding.chipCatMarvelMovies, activeCategoryFilter == "marvel_movies")
            styleCatChip(binding.chipCatMarvelSeries, activeCategoryFilter == "marvel_series")
            styleCatChip(binding.chipCatAction, activeCategoryFilter == "action")
            styleCatChip(binding.chipCatDrama, activeCategoryFilter == "drama")
            styleCatChip(binding.chipCatComedy, activeCategoryFilter == "comedy")
            styleCatChip(binding.chipCatThriller, activeCategoryFilter == "thriller")
            styleCatChip(binding.chipCatSciFi, activeCategoryFilter == "scifi")
            styleCatChip(binding.chipCatHorror, activeCategoryFilter == "horror")
            styleCatChip(binding.chipCatRomance, activeCategoryFilter == "romance")

            binding.chipTamilOnlyToggle.text = if (tamilAudioOnly) "Tamil Only ✓" else "All Languages"
            binding.chipTamilOnlyToggle.setTextColor(
                Color.parseColor(if (tamilAudioOnly) "#34D399" else "#CBD5E1")
            )
        }

        val selectCategory: (String) -> Unit = { filter ->
            if (expandedSection != null) {
                closeCategoryGrid()
            }
            activeCategoryFilter = filter
            when (filter) {
                "hollywood" -> {
                    activeSlideTab = "hollywood"
                    slideIndex = 0
                }
                "dubbed" -> {
                    activeSlideTab = "dubbed"
                    slideIndex = 0
                }
                "1tamilmv" -> {
                    activeSlideTab = "tamil"
                    slideIndex = 0
                }
            }
            refreshFilterChips()
            renderHeroBanner()
            renderCombinedSections()
        }

        binding.chipCatAll.setOnClickListener { selectCategory("all") }
        binding.chipCatTamilMv.setOnClickListener { selectCategory("1tamilmv") }
        binding.chipCatHollywood.setOnClickListener { selectCategory("hollywood") }
        binding.chipCatDubbed.setOnClickListener { selectCategory("dubbed") }
        binding.chipCatDubbedSeries.setOnClickListener { selectCategory("dubbed_series") }
        binding.chipCatWebHd.setOnClickListener { selectCategory("webhd") }
        binding.chipCatPreDvd.setOnClickListener { selectCategory("predvd") }
        binding.chipCatClassics.setOnClickListener { selectCategory("classics") }
        binding.chipCatSeries.setOnClickListener { selectCategory("series") }
        binding.chipCatMarvelMovies.setOnClickListener { selectCategory("marvel_movies") }
        binding.chipCatMarvelSeries.setOnClickListener { selectCategory("marvel_series") }
        binding.chipCatAction.setOnClickListener { selectCategory("action") }
        binding.chipCatDrama.setOnClickListener { selectCategory("drama") }
        binding.chipCatComedy.setOnClickListener { selectCategory("comedy") }
        binding.chipCatThriller.setOnClickListener { selectCategory("thriller") }
        binding.chipCatSciFi.setOnClickListener { selectCategory("scifi") }
        binding.chipCatHorror.setOnClickListener { selectCategory("horror") }
        binding.chipCatRomance.setOnClickListener { selectCategory("romance") }

        binding.chipTamilOnlyToggle.setOnClickListener {
            tamilAudioOnly = !tamilAudioOnly
            refreshFilterChips()
            renderCombinedSections()
            expandedSection?.let { openCategoryGrid(it) }
            val q = binding.etMovieSearch.text?.toString()?.trim().orEmpty()
            if (q.isNotEmpty()) performSearch(q)
        }

        binding.btnMoviesRefresh.setOnClickListener {
            loadMoviesHome(forceRefresh = true)
        }

        refreshFilterChips()
    }

    private fun setupHeroSlideControls() {
        val selectSlideTab: (String) -> Unit = { tab ->
            activeSlideTab = tab
            slideIndex = 0
            renderHeroBanner()
            mainHandler.removeCallbacks(slideAutoRunnable)
            mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
        }

        binding.tabSlideTamil.setOnClickListener { selectSlideTab("tamil") }
        binding.tabSlideHollywood.setOnClickListener { selectSlideTab("hollywood") }
        binding.tabSlideDubbed.setOnClickListener { selectSlideTab("dubbed") }

        binding.btnSlidePrev.setOnClickListener {
            val list = getSlideMoviesForTab(activeSlideTab)
            if (list.isNotEmpty()) {
                slideIndex = (slideIndex - 1 + list.size) % list.size
                renderHeroBanner()
                mainHandler.removeCallbacks(slideAutoRunnable)
                mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
            }
        }

        binding.btnSlideNext.setOnClickListener {
            val list = getSlideMoviesForTab(activeSlideTab)
            if (list.isNotEmpty()) {
                slideIndex = (slideIndex + 1) % list.size
                renderHeroBanner()
                mainHandler.removeCallbacks(slideAutoRunnable)
                mainHandler.postDelayed(slideAutoRunnable, SLIDE_INTERVAL_MS)
            }
        }
    }

    private fun styleExpandedSortChips() {
        fun styleChip(chip: TextView, selected: Boolean) {
            chip.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            chip.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
        }
        styleChip(binding.chipSortLatest, expandedSortMode == "latest")
        styleChip(binding.chipSortYear, expandedSortMode == "year")
        styleChip(binding.chipSortAlpha, expandedSortMode == "alpha")
    }

    private fun setupExpandedGridControls() {
        binding.btnExpandedBack.setOnClickListener {
            closeCategoryGrid()
        }

        binding.chipSortLatest.setOnClickListener {
            expandedSortMode = "latest"
            styleExpandedSortChips()
            refreshExpandedGridList()
        }
        binding.chipSortYear.setOnClickListener {
            expandedSortMode = "year"
            styleExpandedSortChips()
            refreshExpandedGridList()
        }
        binding.chipSortAlpha.setOnClickListener {
            expandedSortMode = "alpha"
            styleExpandedSortChips()
            refreshExpandedGridList()
        }

        binding.etExpandedFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                refreshExpandedGridList()
            }
            override fun afterTextChanged(s: Editable?) {}
        })
        styleExpandedSortChips()
    }

    private fun openCategoryGrid(section: MovieCategorySection) {
        expandedSection = section
        expandedSortMode = "latest"
        styleExpandedSortChips()
        binding.etExpandedFilter.setText("")
        binding.tvExpandedTitle.text = section.title
        refreshExpandedGridList()
        binding.scrollMoviesContent.visibility = View.GONE
        binding.layoutExpandedCategory.visibility = View.VISIBLE
    }

    private fun refreshExpandedGridList() {
        val sec = expandedSection ?: return
        val q = binding.etExpandedFilter.text?.toString()?.trim()?.lowercase(Locale.US).orEmpty()
        val baseMovies = if (tamilAudioOnly && !sec.isContinueWatching) {
            sec.movies.filter { it.hasTamilAudio }
        } else {
            sec.movies
        }
        val filtered = if (q.isEmpty()) {
            baseMovies
        } else {
            baseMovies.filter {
                it.name.lowercase(Locale.US).contains(q) ||
                    (it.releaseYear?.contains(q) == true) ||
                    (it.description?.lowercase(Locale.US)?.contains(q) == true)
            }
        }
        val sorted = when (expandedSortMode) {
            "year" -> filtered.sortedByDescending { it.releaseYear?.take(4)?.toIntOrNull() ?: 0 }
            "alpha" -> filtered.sortedBy { it.name.lowercase(Locale.US) }
            else -> filtered
        }
        binding.tvExpandedCount.text = "${sorted.size} of ${baseMovies.size} titles · Tap any poster to stream"
        expandedGridAdapter.submitList(sorted)
    }

    private fun closeCategoryGrid() {
        expandedSection = null
        binding.layoutExpandedCategory.visibility = View.GONE
        binding.scrollMoviesContent.visibility = View.VISIBLE
    }

    private fun setupSearchControls() {
        binding.etMovieSearch.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                val query = s?.toString()?.trim().orEmpty()
                binding.btnClearMovieSearch.visibility =
                    if (query.isNotEmpty()) View.VISIBLE else View.GONE

                pendingSearchRunnable?.let { mainHandler.removeCallbacks(it) }
                if (query.isEmpty()) {
                    searchJob?.cancel()
                    binding.layoutSearchResults.visibility = View.GONE
                    binding.pbSearchLoading.visibility = View.GONE
                    return
                }

                val runnable = Runnable { performSearch(query) }
                pendingSearchRunnable = runnable
                mainHandler.postDelayed(runnable, 450L)
            }

            override fun afterTextChanged(s: Editable?) {}
        })

        binding.etMovieSearch.setOnEditorActionListener { v, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_SEARCH) {
                val query = v.text?.toString()?.trim().orEmpty()
                pendingSearchRunnable?.let { mainHandler.removeCallbacks(it) }
                if (query.isNotEmpty()) {
                    performSearch(query)
                }
                true
            } else {
                false
            }
        }

        binding.btnClearMovieSearch.setOnClickListener {
            binding.etMovieSearch.setText("")
        }
    }

    private fun performSearch(query: String) {
        searchJob?.cancel()
        binding.layoutSearchResults.visibility = View.VISIBLE
        binding.pbSearchLoading.visibility = View.VISIBLE
        binding.tvSearchResultHeader.text = "Searching \"$query\"..."

        searchJob = lifecycleScope.launch {
            try {
                val rawResults = StremioMoviesRepository.searchMovies(query)
                val results = if (tamilAudioOnly) {
                    rawResults.filter { it.hasTamilAudio }
                } else {
                    rawResults
                }
                binding.pbSearchLoading.visibility = View.GONE
                if (results.isEmpty()) {
                    binding.tvSearchResultHeader.text = "No Tamil audio results for \"$query\""
                    searchPosterAdapter.submitList(emptyList())
                } else {
                    binding.tvSearchResultHeader.text = "Tamil Results (${results.size})"
                    searchPosterAdapter.submitList(results)
                }
            } catch (_: Exception) {
                binding.pbSearchLoading.visibility = View.GONE
                binding.tvSearchResultHeader.text = "Search failed — check connection"
            }
        }
    }

    private fun loadMoviesHome(forceRefresh: Boolean) {
        homeLoadJob?.cancel()
        binding.layoutMoviesError.visibility = View.GONE
        binding.layoutExpandedCategory.visibility = View.GONE
        expandedSection = null
        binding.scrollMoviesContent.visibility = View.GONE
        binding.shimmerMoviesHome.visibility = View.VISIBLE
        binding.shimmerMoviesHome.startShimmer()

        homeLoadJob = lifecycleScope.launch {
            try {
                val homeResult = StremioMoviesRepository.loadHomeCatalogs(
                    context = this@MoviesActivity,
                    forceRefresh = forceRefresh
                )
                remoteSections = homeResult.sections
                lastTmvSignature = homeResult.tamilmvSignature.orEmpty()
                lastSyncedAtMs = if (homeResult.tamilmvSyncedAt > 0L) {
                    homeResult.tamilmvSyncedAt
                } else {
                    System.currentTimeMillis()
                }

                updateSourceBadge(
                    hasTmv = !homeResult.tamilmvActiveMirror.isNullOrBlank(),
                    usedFallbackOnly = homeResult.usedFallbackOnly,
                    syncedAtMs = lastSyncedAtMs
                )

                slideIndex = 0
                renderHeroBanner()
                renderCombinedSections()

                binding.shimmerMoviesHome.stopShimmer()
                binding.shimmerMoviesHome.visibility = View.GONE
                binding.layoutMoviesError.visibility = View.GONE
                binding.scrollMoviesContent.visibility = View.VISIBLE
            } catch (e: Exception) {
                binding.shimmerMoviesHome.stopShimmer()
                binding.shimmerMoviesHome.visibility = View.GONE
                binding.scrollMoviesContent.visibility = View.GONE
                binding.layoutMoviesError.visibility = View.VISIBLE
                binding.tvMoviesErrorMsg.text = e.message?.takeIf { it.isNotBlank() }
                    ?: "Unable to load movie catalogs. Check your internet connection."
            }
        }
    }

    private fun syncTamilMvUpdates(silent: Boolean) {
        if (remoteSections.isEmpty()) return
        if (autoSyncJob?.isActive == true) return

        autoSyncJob = lifecycleScope.launch {
            try {
                val bundle = StremioMoviesRepository.fetchLiveTamilMvBundle(forceRefresh = true)
                if (bundle.sections.isEmpty()) return@launch

                lastSyncedAtMs = bundle.syncedAt
                if (bundle.signature.isNotBlank() && bundle.signature != lastTmvSignature) {
                    val prevIds = remoteSections
                        .filter { it.id.startsWith("tmv_") }
                        .flatMap { it.movies }
                        .mapTo(HashSet()) { it.id }

                    val nextIds = bundle.sections.flatMap { it.movies }.mapTo(HashSet()) { it.id }
                    val newCount = nextIds.count { !prevIds.contains(it) }

                    lastTmvSignature = bundle.signature
                    val nonTmv = remoteSections.filterNot { it.id.startsWith("tmv_") }
                    remoteSections = bundle.sections + nonTmv

                    renderHeroBanner()
                    renderCombinedSections()

                    val openSec = expandedSection
                    if (openSec != null && openSec.id.startsWith("tmv_")) {
                        bundle.sections.firstOrNull { it.id == openSec.id }?.let { updated ->
                            expandedSection = updated
                            binding.tvExpandedTitle.text = updated.title
                            refreshExpandedGridList()
                        }
                    }

                    updateSourceBadge(
                        hasTmv = !bundle.mirrorUsed.isNullOrBlank(),
                        usedFallbackOnly = false,
                        syncedAtMs = bundle.syncedAt
                    )

                    if (!silent && newCount > 0) {
                        Toast.makeText(
                            this@MoviesActivity,
                            "1TamilMV Updated: +$newCount new movie${if (newCount > 1) "s" else ""}",
                            Toast.LENGTH_SHORT
                        ).show()
                    }
                } else {
                    updateSourceBadge(
                        hasTmv = !bundle.mirrorUsed.isNullOrBlank(),
                        usedFallbackOnly = false,
                        syncedAtMs = bundle.syncedAt
                    )
                }
            } catch (_: Exception) {
                // Silent background auto-update failure should never interrupt playback/browsing
            }
        }
    }

    private fun updateSourceBadge(hasTmv: Boolean, usedFallbackOnly: Boolean, syncedAtMs: Long) {
        val timeLabel = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(syncedAtMs))
        val uniqueCount = remoteSections.flatMap { it.movies }.map { it.id }.distinct().size
        binding.tvMoviesSourceBadge.text = when {
            hasTmv && uniqueCount > 0 -> "1TamilMV · $uniqueCount · $timeLabel"
            hasTmv -> "1TamilMV · $timeLabel"
            usedFallbackOnly -> "Cinemeta · DoH"
            else -> "Tamil OTT · $uniqueCount"
        }
    }

    private fun getFilteredRemoteSections(): List<MovieCategorySection> {
        return remoteSections
            .filter { sec ->
                when (activeCategoryFilter) {
                    "1tamilmv" -> sec.id.startsWith("tmv_")
                    "hollywood" -> sec.id == "tmv_hollywood"
                    "dubbed" -> sec.id == "tmv_dubbed" || sec.id == "tamil_dubbed"
                    "dubbed_series" -> sec.id == "tmv_dubbed_series" || sec.id == "mf_dubbed_series"
                    "webhd" -> sec.id == "tmv_webhd" || sec.id == "tamil_hdrip"
                    "predvd" -> sec.id == "tmv_predvd" || sec.id == "tamil_tcrip"
                    "classics" -> sec.id == "tmv_classics" || sec.id == "tamil_old"
                    "series" -> sec.id == "tmv_series" ||
                        sec.id == "tmv_dubbed_series" ||
                        sec.id == "mf_tamil_series" ||
                        sec.id == "mf_dubbed_series" ||
                        sec.id == "marvel_series"
                    "marvel_movies" -> sec.id == "marvel_movies"
                    "marvel_series" -> sec.id == "marvel_series"
                    "action" -> sec.id == "genre_action"
                    "drama" -> sec.id == "genre_drama"
                    "comedy" -> sec.id == "genre_comedy"
                    "thriller" -> sec.id == "genre_thriller"
                    "scifi" -> sec.id == "genre_scifi"
                    "horror" -> sec.id == "genre_horror"
                    "romance" -> sec.id == "genre_romance"
                    else -> true
                }
            }
            .map { sec ->
                val filteredMovies = if (tamilAudioOnly) {
                    sec.movies.filter { it.hasTamilAudio }
                } else {
                    sec.movies
                }
                sec.copy(movies = filteredMovies)
            }
            .filter { it.movies.isNotEmpty() }
    }

    private fun renderCombinedSections() {
        val combined = ArrayList<MovieCategorySection>(remoteSections.size + 1)
        if (activeCategoryFilter == "all") {
            val continueItems = MoviesPreferences.getContinueWatchingItems(this)
            if (continueItems.isNotEmpty()) {
                combined.add(
                    MovieCategorySection(
                        id = "continue_watching",
                        title = "Continue Watching",
                        subtitle = "${continueItems.size} saved",
                        sourceTag = "Local",
                        movies = continueItems,
                        isContinueWatching = true
                    )
                )
            }
        }
        combined.addAll(getFilteredRemoteSections())
        categoryAdapter.submitSections(combined)
    }

    private fun getSlideMoviesForTab(tab: String): List<MovieCatalogItem> {
        val targetSectionId = when (tab) {
            "hollywood" -> "tmv_hollywood"
            "dubbed" -> "tmv_dubbed"
            else -> "tmv_tamil"
        }
        val sec = remoteSections.firstOrNull { it.id == targetSectionId }
            ?: remoteSections.firstOrNull { it.id.startsWith("tmv_") }
            ?: remoteSections.firstOrNull()
        val list = sec?.movies.orEmpty()
        val withArt = list.filter { !it.posterUrl.isNullOrBlank() || !it.backgroundUrl.isNullOrBlank() }
        return (withArt.ifEmpty { list }).take(10)
    }

    private fun styleSlideTab(view: TextView, selected: Boolean) {
        view.setBackgroundResource(
            if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
        )
        view.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
    }

    private fun renderHeroBanner() {
        styleSlideTab(binding.tabSlideTamil, activeSlideTab == "tamil")
        styleSlideTab(binding.tabSlideHollywood, activeSlideTab == "hollywood")
        styleSlideTab(binding.tabSlideDubbed, activeSlideTab == "dubbed")

        val slides = getSlideMoviesForTab(activeSlideTab)
        if (slides.isEmpty() || activeCategoryFilter in setOf(
                "dubbed_series", "webhd", "predvd", "classics", "series",
                "marvel_movies", "marvel_series", "action", "drama", "comedy",
                "thriller", "scifi", "horror", "romance"
            )
        ) {
            binding.cardHeroBanner.visibility = View.GONE
            currentSlideMovie = null
            return
        }

        if (slideIndex >= slides.size) slideIndex = 0
        val candidate = slides[slideIndex]
        currentSlideMovie = candidate

        binding.cardHeroBanner.visibility = View.VISIBLE
        binding.tvSlideCounter.text = "${slideIndex + 1}/${slides.size}"
        binding.tvHeroTitle.text = candidate.name

        val tabLabel = when (activeSlideTab) {
            "hollywood" -> "1TAMILMV · HOLLYWOOD"
            "dubbed" -> "1TAMILMV · DUBBED"
            else -> "1TAMILMV · TAMIL"
        }
        binding.tvHeroBadge.text = tabLabel
        binding.tvHeroAudioBadge.text = candidate.audioBadge?.takeIf { it.isNotBlank() } ?: "TAMIL AUDIO"

        val qBadge = candidate.qualityBadge?.takeIf { it.isNotBlank() }
        if (qBadge != null) {
            binding.tvHeroQualityBadge.visibility = View.VISIBLE
            binding.tvHeroQualityBadge.text = qBadge
        } else {
            binding.tvHeroQualityBadge.visibility = View.GONE
        }

        val metaParts = ArrayList<String>(3)
        candidate.releaseYear?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
        candidate.imdbRating?.takeIf { it.isNotBlank() && it != "0" }?.let { metaParts.add("IMDb ★ $it") }
        candidate.description?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
        binding.tvHeroMeta.text = metaParts.joinToString("  ·  ").ifBlank {
            "1TamilMV Auto-Updated Feed · Tamil Audio & Multi-Track Ready"
        }

        val heroImg = candidate.backgroundUrl ?: candidate.posterUrl
        binding.ivHeroBackdrop.dispose()
        if (!heroImg.isNullOrBlank()) {
            binding.ivHeroBackdrop.load(heroImg, MoviesNetworkClient.imageLoader(this)) {
                crossfade(true)
                error(R.drawable.movies_bg_poster_placeholder)
            }
        } else {
            binding.ivHeroBackdrop.setImageResource(R.drawable.movies_bg_poster_placeholder)
        }

        binding.btnHeroInfo.setOnClickListener {
            showMovieDetailBottomSheet(candidate)
        }
        binding.btnHeroPlay.setOnClickListener {
            quickPlayHeroMovie(candidate)
        }
        binding.cardHeroBanner.setOnClickListener {
            showMovieDetailBottomSheet(candidate)
        }
    }

    private fun quickPlayHeroMovie(movie: MovieCatalogItem) {
        Toast.makeText(this, "Finding smooth fast Tamil HD stream for ${movie.name}...", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val (streams, _) = try {
                StremioMoviesRepository.fetchStreamsForMovie(
                    context = this@MoviesActivity,
                    movieId = movie.id,
                    topicUrl = movie.topicUrl,
                    imdbIdHint = movie.imdbId,
                    tamilOnly = true,
                    movieTitleHint = movie.name,
                    releaseYearHint = movie.releaseYear
                )
            } catch (_: Exception) {
                emptyList<MovieStreamOption>() to 0
            }
            if (isFinishing || isDestroyed) return@launch
            val best = TorrentTrackersConfig.selectSmartDefaultStream(
                streams = streams,
                preferTamil = true
            )
            if (best != null) {
                launchMoviePlayer(movie, best, streams)
            } else {
                showMovieDetailBottomSheet(movie)
            }
        }
    }

    private fun isSeriesItem(movie: MovieCatalogItem): Boolean {
        if (movie.isSeries) return true
        val src = movie.catalogSource.lowercase(Locale.US)
        val desc = movie.description.orEmpty().lowercase(Locale.US)
        val name = movie.name.lowercase(Locale.US)
        return src.contains("series") ||
            Regex("""\b(s\d{1,2}\s*ep|season\s*\d+|web\s*series|ep\s*\(\d+)\b""").containsMatchIn("$name $desc")
    }

    private fun showMovieDetailBottomSheet(initialMovie: MovieCatalogItem) {
        if (isFinishing || isDestroyed) return
        val dialog = BottomSheetDialog(this)
        val sheetBinding = MoviesBottomSheetDetailBinding.inflate(layoutInflater)
        dialog.setContentView(sheetBinding.root)
        dialog.behavior.state = BottomSheetBehavior.STATE_EXPANDED
        dialog.behavior.skipCollapsed = true

        val imageLoader = MoviesNetworkClient.imageLoader(this)
        val isSeries = isSeriesItem(initialMovie) &&
            (initialMovie.id.startsWith("tmv:") || initialMovie.id.startsWith("tt"))
        var currentMovie = initialMovie
        var allStreams: List<MovieStreamOption> = emptyList()
        var totalBeforeFilter = 0
        var activeFilter = "all" // "all" | "fast" | "pure_tamil" | "multi_audio" | "1080p" | "4k"
        var includeOtherAudio = false

        var showRawSourcesMode = !isSeries
        var seriesResult: SeriesEpisodesResult? = null
        var requestedSeriesQuality = "1080p"
        var selectedSeriesSeason: Int? = null

        fun bindMovieHeader(movie: MovieCatalogItem) {
            sheetBinding.tvDetailTitle.text = movie.name
            val metaParts = ArrayList<String>(5)
            if (isSeries) metaParts.add("Web Series")
            movie.audioBadge?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.qualityBadge?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.releaseYear?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.runtime?.takeIf { it.isNotBlank() }?.let { metaParts.add(it) }
            movie.imdbRating?.takeIf { it.isNotBlank() && it != "0" }?.let { metaParts.add("IMDb ★ $it") }
            if (movie.genres.isNotEmpty()) {
                metaParts.add(movie.genres.take(3).joinToString(", "))
            }
            val resumeMs = MoviesPreferences.getResumePositionMs(this, movie.id)
            if (resumeMs >= 3_000L) {
                val mins = resumeMs / 60_000L
                metaParts.add("Resume at ${mins}m")
            }
            sheetBinding.tvDetailMeta.text = metaParts.joinToString(" · ").ifBlank { movie.catalogSource }
            sheetBinding.tvDetailOverview.text = movie.description?.takeIf { it.isNotBlank() }
                ?: if (isSeries) {
                    "Episode-wise 1080p Tamil Web Series playback ready (auto-fallback if 1080p unavailable)."
                } else {
                    "Multi-audio & 1TamilMV streaming ready. Switch Tamil / English / Telugu / Hindi audio tracks inside the player."
                }

            val poster = movie.posterUrl ?: movie.backgroundUrl
            if (!poster.isNullOrBlank()) {
                sheetBinding.ivDetailPoster.load(poster, imageLoader) {
                    crossfade(true)
                    error(R.drawable.movies_bg_poster_placeholder)
                }
            }
        }

        val streamAdapter = MoviesStreamAdapter(
            onStreamDownloadClick = { chosenStream ->
                startDirectMovieDownload(currentMovie, chosenStream)
            },
            onStreamClick = { chosenStream ->
                runCatching { if (dialog.isShowing) dialog.dismiss() }
                launchMoviePlayer(currentMovie, chosenStream, allStreams)
            }
        )
        val episodeAdapter = MoviesEpisodeAdapter { ep ->
            val epMovie = currentMovie.copy(
                id = "${currentMovie.id}_s${ep.season}e${ep.episode}",
                name = "${currentMovie.name} · S${ep.season}E${ep.episode.toString().padStart(2, '0')}"
            )
            if (!ep.resolveOnPlay) {
                runCatching { if (dialog.isShowing) dialog.dismiss() }
                launchMoviePlayer(epMovie, ep.toStreamOption(), allStreams)
                return@MoviesEpisodeAdapter
            }
            Toast.makeText(
                this,
                "Finding fastest ${ep.qualityLabel} source for ${epMovie.name}...",
                Toast.LENGTH_SHORT
            ).show()
            lifecycleScope.launch {
                val (tamilStreams, _) = try {
                    StremioMoviesRepository.fetchStreamsForMovie(
                        context = this@MoviesActivity,
                        movieId = currentMovie.id,
                        imdbIdHint = currentMovie.imdbId,
                        tamilOnly = true,
                        season = ep.season,
                        episode = ep.episode,
                        movieTitleHint = currentMovie.name,
                        releaseYearHint = currentMovie.releaseYear
                    )
                } catch (_: Exception) {
                    emptyList<MovieStreamOption>() to 0
                }
                val finalStreams = if (tamilStreams.isNotEmpty()) {
                    tamilStreams
                } else {
                    try {
                        StremioMoviesRepository.fetchStreamsForMovie(
                            context = this@MoviesActivity,
                            movieId = currentMovie.id,
                            imdbIdHint = currentMovie.imdbId,
                            tamilOnly = false,
                            season = ep.season,
                            episode = ep.episode,
                            movieTitleHint = currentMovie.name,
                            releaseYearHint = currentMovie.releaseYear
                        ).first
                    } catch (_: Exception) {
                        emptyList<MovieStreamOption>()
                    }
                }
                if (isFinishing || isDestroyed) return@launch
                val chosen = finalStreams.firstOrNull {
                    it.qualityLabel.equals(ep.qualityLabel, ignoreCase = true)
                } ?: finalStreams.firstOrNull()
                if (chosen != null) {
                    runCatching { if (dialog.isShowing) dialog.dismiss() }
                    launchMoviePlayer(epMovie, chosen, finalStreams)
                } else {
                    Toast.makeText(
                        this@MoviesActivity,
                        "No playable sources found for S${ep.season}E${ep.episode} yet.",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        }
        sheetBinding.rvMovieStreams.layoutManager = LinearLayoutManager(this)
        sheetBinding.rvMovieStreams.adapter = if (showRawSourcesMode) streamAdapter else episodeAdapter

        fun updateFilterChipsUi() {
            val activeText = Color.parseColor("#FFFFFF")
            val mutedText = Color.parseColor("#CBD5E1")

            fun styleChip(view: TextView, selected: Boolean) {
                view.setBackgroundResource(
                    if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
                )
                view.setTextColor(if (selected) activeText else mutedText)
            }

            styleChip(sheetBinding.chipStreamAll, activeFilter == "all")
            styleChip(sheetBinding.chipStreamFast, activeFilter == "fast")
            styleChip(sheetBinding.chipStreamPureTamil, activeFilter == "pure_tamil")
            styleChip(sheetBinding.chipStreamMultiAudio, activeFilter == "multi_audio")
            styleChip(sheetBinding.chipStream1080p, activeFilter == "1080p")
            styleChip(sheetBinding.chipStream4k, activeFilter == "4k")

            sheetBinding.chipToggleAllLangs.text =
                if (includeOtherAudio) "Showing All Audio ✓" else "Include Other Audio"
            sheetBinding.chipToggleAllLangs.setTextColor(
                Color.parseColor(if (includeOtherAudio) "#34D399" else "#22D3EE")
            )
        }

        fun applyStreamFilter() {
            updateFilterChipsUi()
            sheetBinding.rvMovieStreams.adapter = streamAdapter
            val filtered = when (activeFilter) {
                "fast" -> allStreams.filter { it.isFastRecommended || it.fastPlayScore >= 260 }
                    .sortedByDescending { it.fastPlayScore }
                "pure_tamil" -> allStreams.filter { it.isPureTamil }
                "multi_audio" -> allStreams.filter { it.isMultiAudio }
                "1080p" -> allStreams.filter { it.qualityLabel.equals("1080p", ignoreCase = true) }
                "4k" -> allStreams.filter {
                    it.qualityLabel.equals("4K", ignoreCase = true) ||
                        it.qualityLabel.equals("1440p", ignoreCase = true)
                }
                else -> allStreams
            }
            if (filtered.isEmpty()) {
                sheetBinding.rvMovieStreams.visibility = View.GONE
                sheetBinding.layoutStreamsEmpty.visibility = View.VISIBLE
                sheetBinding.tvStreamsEmptyMsg.text = if (allStreams.isEmpty()) {
                    if (totalBeforeFilter > 0 && !includeOtherAudio) {
                        "$totalBeforeFilter non-Tamil streams hidden. Tap 'Include Other Audio' above or Retry."
                    } else {
                        "No playable streams found from 1TamilMV, TorrentsDB, Torrentio or MediaFusion."
                    }
                } else {
                    "No streams match the selected filter. Tap All Tamil."
                }
            } else {
                sheetBinding.layoutStreamsEmpty.visibility = View.GONE
                sheetBinding.rvMovieStreams.visibility = View.VISIBLE
                streamAdapter.submitList(filtered)
            }
        }

        fun fetchStreams() {
            sheetBinding.tvStreamsLoadingMsg.text =
                "Fetching Tamil & Multi-Audio streams from 1TamilMV, TorrentsDB, Torrentio & MediaFusion..."
            sheetBinding.layoutStreamsLoading.visibility = View.VISIBLE
            sheetBinding.layoutStreamsEmpty.visibility = View.GONE
            sheetBinding.rvMovieStreams.visibility = View.GONE

            lifecycleScope.launch {
                val (streams, rawTotal) = try {
                    StremioMoviesRepository.fetchStreamsForMovie(
                        context = this@MoviesActivity,
                        movieId = currentMovie.id,
                        topicUrl = currentMovie.topicUrl,
                        imdbIdHint = currentMovie.imdbId,
                        tamilOnly = !includeOtherAudio,
                        movieTitleHint = currentMovie.name,
                        releaseYearHint = currentMovie.releaseYear
                    )
                } catch (_: Exception) {
                    emptyList<MovieStreamOption>() to 0
                }
                if (!dialog.isShowing) return@launch
                allStreams = streams
                totalBeforeFilter = rawTotal
                sheetBinding.layoutStreamsLoading.visibility = View.GONE
                if (showRawSourcesMode) {
                    applyStreamFilter()
                }
            }
        }

        fun createSmallPillChip(label: String, selected: Boolean, onClick: () -> Unit): TextView {
            val density = resources.displayMetrics.density
            val tv = TextView(this)
            tv.text = label
            tv.textSize = 11.5f
            tv.setTypeface(null, android.graphics.Typeface.BOLD)
            tv.gravity = android.view.Gravity.CENTER
            tv.setPadding((12f * density).toInt(), 0, (12f * density).toInt(), 0)
            tv.setBackgroundResource(
                if (selected) R.drawable.movies_bg_play_red else R.drawable.movies_bg_ott_pill
            )
            tv.setTextColor(Color.parseColor(if (selected) "#FFFFFF" else "#CBD5E1"))
            val lp = android.widget.LinearLayout.LayoutParams(
                android.widget.LinearLayout.LayoutParams.WRAP_CONTENT,
                (30f * density).toInt()
            ).apply {
                marginEnd = (6f * density).toInt()
            }
            tv.layoutParams = lp
            tv.isClickable = true
            tv.isFocusable = true
            tv.setOnClickListener { onClick() }
            return tv
        }

        var fetchSeriesEpisodes: ((String) -> Unit)? = null

        fun renderSeriesEpisodesUi() {
            val res = seriesResult
            sheetBinding.layoutSeriesControls.visibility = if (isSeries) View.VISIBLE else View.GONE
            sheetBinding.scrollStreamFilters.visibility = if (showRawSourcesMode) View.VISIBLE else View.GONE
            sheetBinding.btnSeriesToggleMode.text = if (showRawSourcesMode) "Episodes List" else "All Sources"

            if (showRawSourcesMode) {
                sheetBinding.tvSeriesFallbackMsg.visibility = View.GONE
                sheetBinding.scrollSeriesQualities.visibility = View.GONE
                sheetBinding.scrollSeriesSeasons.visibility = View.GONE
                sheetBinding.tvSeriesQualityStatus.text = "All Raw Sources"
                return
            }

            if (res == null) return

            val defaultTag = if (res.selectedQuality.equals("1080p", ignoreCase = true)) {
                "1080p Full HD (Default)"
            } else {
                res.selectedQuality
            }
            sheetBinding.tvSeriesQualityStatus.text =
                "Episodes (${res.episodes.size}) · $defaultTag"

            if (res.usedFallbackQuality && !res.fallbackMessage.isNullOrBlank()) {
                sheetBinding.tvSeriesFallbackMsg.visibility = View.VISIBLE
                sheetBinding.tvSeriesFallbackMsg.text = "⚠ ${res.fallbackMessage}"
            } else {
                sheetBinding.tvSeriesFallbackMsg.visibility = View.GONE
            }

            sheetBinding.llSeriesQualityChips.removeAllViews()
            if (res.availableQualities.isNotEmpty()) {
                sheetBinding.scrollSeriesQualities.visibility = View.VISIBLE
                for (q in res.availableQualities) {
                    val isSelected = q.equals(res.selectedQuality, ignoreCase = true)
                    val label = if (q.equals("1080p", ignoreCase = true)) "1080p ★" else q
                    sheetBinding.llSeriesQualityChips.addView(
                        createSmallPillChip(label, isSelected) {
                            if (!q.equals(res.selectedQuality, ignoreCase = true)) {
                                requestedSeriesQuality = q
                                fetchSeriesEpisodes?.invoke(q)
                            }
                        }
                    )
                }
            } else {
                sheetBinding.scrollSeriesQualities.visibility = View.GONE
            }

            val seasons = res.seasons
            if (seasons.size > 1) {
                if (selectedSeriesSeason == null || !seasons.contains(selectedSeriesSeason)) {
                    selectedSeriesSeason = seasons.first()
                }
                sheetBinding.llSeriesSeasonChips.removeAllViews()
                sheetBinding.scrollSeriesSeasons.visibility = View.VISIBLE
                for (s in seasons) {
                    sheetBinding.llSeriesSeasonChips.addView(
                        createSmallPillChip("Season $s", s == selectedSeriesSeason) {
                            selectedSeriesSeason = s
                            renderSeriesEpisodesUi()
                        }
                    )
                }
            } else {
                selectedSeriesSeason = seasons.firstOrNull()
                sheetBinding.scrollSeriesSeasons.visibility = View.GONE
            }

            val visibleEpisodes = if (selectedSeriesSeason != null && seasons.size > 1) {
                res.episodes.filter { it.season == selectedSeriesSeason }
            } else {
                res.episodes
            }

            sheetBinding.rvMovieStreams.adapter = episodeAdapter
            if (visibleEpisodes.isEmpty()) {
                sheetBinding.rvMovieStreams.visibility = View.GONE
                sheetBinding.layoutStreamsEmpty.visibility = View.VISIBLE
                sheetBinding.tvStreamsEmptyMsg.text =
                    res.fallbackMessage ?: "No episode pack found. Tap 'All Sources' above to view all torrent links."
            } else {
                sheetBinding.layoutStreamsEmpty.visibility = View.GONE
                sheetBinding.rvMovieStreams.visibility = View.VISIBLE
                episodeAdapter.submitList(visibleEpisodes)
            }
        }

        fetchSeriesEpisodes = { quality ->
            sheetBinding.layoutSeriesControls.visibility = View.VISIBLE
            sheetBinding.scrollStreamFilters.visibility = View.GONE
            sheetBinding.tvStreamsLoadingMsg.text =
                "Loading $quality episodes (Episode 1, 2, 3...) from 1TamilMV..."
            sheetBinding.layoutStreamsLoading.visibility = View.VISIBLE
            sheetBinding.layoutStreamsEmpty.visibility = View.GONE
            sheetBinding.rvMovieStreams.visibility = View.GONE

            lifecycleScope.launch {
                val res = try {
                    StremioMoviesRepository.fetchSeriesEpisodes(
                        seriesId = currentMovie.id,
                        topicUrl = currentMovie.topicUrl,
                        requestedQuality = quality
                    )
                } catch (_: Exception) {
                    SeriesEpisodesResult(
                        seriesId = currentMovie.id,
                        requestedQuality = quality,
                        selectedQuality = quality,
                        usedFallbackQuality = false,
                        fallbackMessage = "Unable to load episode pack. Tap All Sources or Retry."
                    )
                }
                if (!dialog.isShowing) return@launch
                seriesResult = res
                sheetBinding.layoutStreamsLoading.visibility = View.GONE
                if (!showRawSourcesMode) {
                    renderSeriesEpisodesUi()
                }
            }
        }

        sheetBinding.btnSeriesToggleMode.setOnClickListener {
            showRawSourcesMode = !showRawSourcesMode
            if (showRawSourcesMode) {
                renderSeriesEpisodesUi()
                if (allStreams.isEmpty()) {
                    fetchStreams()
                } else {
                    applyStreamFilter()
                }
            } else {
                if (seriesResult == null) {
                    fetchSeriesEpisodes?.invoke(requestedSeriesQuality)
                } else {
                    renderSeriesEpisodesUi()
                }
            }
        }

        sheetBinding.chipStreamAll.setOnClickListener {
            activeFilter = "all"
            applyStreamFilter()
        }
        sheetBinding.chipStreamFast.setOnClickListener {
            activeFilter = "fast"
            applyStreamFilter()
        }
        sheetBinding.chipStreamPureTamil.setOnClickListener {
            activeFilter = "pure_tamil"
            applyStreamFilter()
        }
        sheetBinding.chipStreamMultiAudio.setOnClickListener {
            activeFilter = "multi_audio"
            applyStreamFilter()
        }
        sheetBinding.chipStream1080p.setOnClickListener {
            activeFilter = "1080p"
            applyStreamFilter()
        }
        sheetBinding.chipStream4k.setOnClickListener {
            activeFilter = "4k"
            applyStreamFilter()
        }
        sheetBinding.chipToggleAllLangs.setOnClickListener {
            includeOtherAudio = !includeOtherAudio
            updateFilterChipsUi()
            fetchStreams()
        }
        sheetBinding.btnRetryStreams.setOnClickListener {
            if (isSeries && !showRawSourcesMode) {
                fetchSeriesEpisodes?.invoke(requestedSeriesQuality)
            } else {
                activeFilter = "all"
                fetchStreams()
            }
        }

        bindMovieHeader(initialMovie)
        updateFilterChipsUi()
        dialog.show()

        // Enrich metadata from Cinemeta while fetching episodes or multi-source streams in parallel
        lifecycleScope.launch {
            val enriched = StremioMoviesRepository.fetchMovieDetails(initialMovie)
            if (dialog.isShowing) {
                currentMovie = enriched
                bindMovieHeader(enriched)
            }
        }
        if (isSeries) {
            fetchSeriesEpisodes?.invoke("1080p")
        } else {
            fetchStreams()
        }
    }

    private fun launchMoviePlayer(
        movie: MovieCatalogItem,
        stream: MovieStreamOption,
        backupPool: List<MovieStreamOption> = emptyList()
    ) {
        if (isFinishing || isDestroyed || isLaunchingPlayer) return
        val orderedCandidates = buildList {
            val seen = HashSet<String>()
            fun push(opt: MovieStreamOption) {
                val cand = opt.toPlaybackCandidate()
                if (!cand.isPlayable) return
                val dedupKey = cand.directUrl ?: "${cand.infoHash.orEmpty().lowercase(Locale.US)}:${cand.fileIdx}"
                if (seen.add(dedupKey)) {
                    add(cand)
                }
            }
            push(stream)
            for (alt in backupPool) {
                if (size >= 6) break
                push(alt)
            }
        }
        if (orderedCandidates.isEmpty()) {
            Toast.makeText(this, "This stream source has no playable link or magnet.", Toast.LENGTH_SHORT).show()
            return
        }
        isLaunchingPlayer = true
        try {
            val intent = Intent(this, PlayerActivity::class.java).apply {
                putExtra(PlayerActivity.EXTRA_IS_MOVIE_MODE, true)
                putExtra(PlayerActivity.EXTRA_IS_AUDIO, false)
                putExtra(PlayerActivity.EXTRA_IS_LIVE_TV, false)
                putExtra(PlayerActivity.EXTRA_TITLE, movie.name)
                putExtra(PlayerActivity.EXTRA_MOVIE_ID, movie.id)
                putExtra(PlayerActivity.EXTRA_MOVIE_POSTER_URL, movie.posterUrl)
                putExtra(PlayerActivity.EXTRA_MOVIE_BACKDROP_URL, movie.backgroundUrl)
                putExtra(PlayerActivity.EXTRA_MOVIE_YEAR, movie.releaseYear)
                putExtra(PlayerActivity.EXTRA_MOVIE_DESC, movie.description)
                putExtra(PlayerActivity.EXTRA_MOVIE_STREAM_TITLE, stream.displayTitle)
                putExtra(
                    PlayerActivity.EXTRA_MOVIE_CANDIDATES_JSON,
                    MoviePlaybackCandidate.toJsonArrayString(orderedCandidates)
                )
            }
            startActivity(intent)
        } catch (e: Throwable) {
            isLaunchingPlayer = false
            Toast.makeText(
                this,
                "Unable to open player: ${e.message ?: "unexpected error"}",
                Toast.LENGTH_SHORT
            ).show()
        }
    }

    private fun startDirectMovieDownload(
        movie: MovieCatalogItem,
        stream: MovieStreamOption
    ) {
        if (isFinishing || isDestroyed) return
        Toast.makeText(
            this,
            "Preparing secure download for ${movie.name}...",
            Toast.LENGTH_SHORT
        ).show()

        lifecycleScope.launch {
            val target = try {
                StremioMoviesRepository.resolveDirectDownloadTarget(movie.name, stream)
            } catch (_: Exception) {
                null
            }
            if (isFinishing || isDestroyed) return@launch
            if (target == null) {
                Toast.makeText(
                    this@MoviesActivity,
                    "Direct file unavailable or requires browser CAPTCHA. Try another direct source.",
                    Toast.LENGTH_LONG
                ).show()
                return@launch
            }

            val parsedUri = runCatching { Uri.parse(target.finalUrl) }.getOrNull()
            val scheme = parsedUri?.scheme?.lowercase(Locale.US)
            if (parsedUri == null || (scheme != "http" && scheme != "https")) {
                Toast.makeText(this@MoviesActivity, "Blocked unsafe download link.", Toast.LENGTH_SHORT).show()
                return@launch
            }

            try {
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                if (dm == null) {
                    Toast.makeText(this@MoviesActivity, "System DownloadManager unavailable.", Toast.LENGTH_SHORT).show()
                    return@launch
                }
                val req = DownloadManager.Request(parsedUri)
                    .setTitle(target.safeFilename)
                    .setDescription("${movie.name} (${stream.qualityLabel})")
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, target.safeFilename)
                    .setAllowedOverMetered(true)
                    .setAllowedOverRoaming(true)
                    .addRequestHeader("User-Agent", target.userAgent)
                target.cookieHeader
                    ?.takeIf { it.isNotBlank() && !it.contains('\r') && !it.contains('\n') }
                    ?.let { req.addRequestHeader("Cookie", it) }
                target.referer
                    ?.takeIf { it.isNotBlank() && !it.contains('\r') && !it.contains('\n') }
                    ?.let { req.addRequestHeader("Referer", it) }

                dm.enqueue(req)
                Toast.makeText(
                    this@MoviesActivity,
                    "Downloading ${target.safeFilename} to Downloads",
                    Toast.LENGTH_LONG
                ).show()
            } catch (e: Exception) {
                Toast.makeText(
                    this@MoviesActivity,
                    "Download could not start: ${e.message ?: "storage error"}",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    companion object {
        private const val SLIDE_INTERVAL_MS = 5_000L
        private const val AUTO_SYNC_INTERVAL_MS = 90_000L
    }
}
