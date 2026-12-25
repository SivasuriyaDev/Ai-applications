package com.mxstudio.player.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.mxstudio.player.model.MovieCatalogItem
import com.mxstudio.player.ui.MxUiState
import com.mxstudio.player.ui.theme.MxAmber
import com.mxstudio.player.ui.theme.MxBorder
import com.mxstudio.player.ui.theme.MxCanvas
import com.mxstudio.player.ui.theme.MxCyan
import com.mxstudio.player.ui.theme.MxEmerald
import com.mxstudio.player.ui.theme.MxSurface1
import com.mxstudio.player.ui.theme.MxSurface2
import com.mxstudio.player.ui.theme.MxTextMuted
import com.mxstudio.player.ui.theme.MxTextPrimary
import com.mxstudio.player.ui.theme.MxTextSecondary

private val DB_CATEGORIES = listOf(
    "all" to "All",
    "tamil_movie" to "Tamil Movies",
    "tamil_series" to "Tamil Series",
    "dubbed_movie" to "Dubbed",
    "dubbed_series" to "Dubbed Series",
    "daily" to "Daily"
)
private val DB_DECADES = listOf("all" to "All Years", "2020s" to "2020s", "2010s" to "2010s", "2000s" to "2000s", "1990s" to "1990s", "1980s" to "1980s")
private val DB_SORTS = listOf("newest" to "Newest", "rating" to "Top Rated", "title" to "A–Z", "oldest" to "Classic")

@Composable
fun MoviesScreen(
    uiState: MxUiState,
    onOpenMovie: (MovieCatalogItem) -> Unit,
    onSearchMovies: (String) -> Unit,
    onSyncDaily: () -> Unit,
    onQueryDatabase: (category: String, decade: String, minRating: Double, sort: String, query: String, page: Int) -> Unit
) {
    var explorerMode by remember { mutableStateOf(false) }
    var dbCategory by remember { mutableStateOf("all") }
    var dbDecade by remember { mutableStateOf("all") }
    var dbSort by remember { mutableStateOf("newest") }
    var dbPage by remember { mutableIntStateOf(1) }

    if (explorerMode) {
        BackHandler { explorerMode = false }
    }

    LaunchedEffect(explorerMode, dbCategory, dbDecade, dbSort, dbPage) {
        if (explorerMode) {
            onQueryDatabase(dbCategory, dbDecade, 0.0, dbSort, uiState.movieSearchQuery, dbPage)
        }
    }

    val continueMovies = remember(uiState.persisted.movieProgressMap) {
        uiState.persisted.movieProgressMap.values
            .sortedByDescending { it.updatedAt }
            .take(10)
            .map { rec ->
                MovieCatalogItem(
                    id = rec.movieId,
                    name = rec.title,
                    posterUrl = rec.posterUrl,
                    releaseYear = rec.releaseYear,
                    isSeries = rec.isSeries,
                    resumeSec = rec.resumeSec,
                    durationSec = rec.durationSec,
                    progressPercent = rec.progressPercent
                )
            }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MxCanvas)
    ) {
        // Header
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp)
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Movies & Series OTT",
                    color = MxAmber,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold
                )
                val totalDb = uiState.moviesHome?.stats?.total ?: 0
                Text(
                    text = if (totalDb > 0) "$totalDb titles · Tamil Cinema (1980–2026)" else "Loading cinema database...",
                    color = MxTextMuted,
                    style = MaterialTheme.typography.bodySmall
                )
            }
            IconButton(
                onClick = onSyncDaily,
                enabled = !uiState.moviesSyncing,
                modifier = Modifier.testTag("movies_sync_button")
            ) {
                if (uiState.moviesSyncing) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = MxAmber)
                } else {
                    Icon(Icons.Filled.Sync, contentDescription = "Sync daily releases", tint = MxAmber)
                }
            }
        }

        // Mode Switcher & Search
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 2.dp)
        ) {
            FilterChip(
                selected = !explorerMode,
                onClick = { explorerMode = false },
                label = { Text("Discover OTT") },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = MxAmber.copy(alpha = 0.2f),
                    selectedLabelColor = MxAmber
                ),
                modifier = Modifier.testTag("movies_discover_tab")
            )
            FilterChip(
                selected = explorerMode,
                onClick = { explorerMode = true },
                label = { Text("Database 1980–2026") },
                colors = FilterChipDefaults.filterChipColors(
                    selectedContainerColor = MxCyan.copy(alpha = 0.2f),
                    selectedLabelColor = MxCyan
                ),
                modifier = Modifier.testTag("movies_explorer_tab")
            )
        }

        OutlinedTextField(
            value = uiState.movieSearchQuery,
            onValueChange = {
                onSearchMovies(it)
                if (explorerMode) {
                    dbPage = 1
                    onQueryDatabase(dbCategory, dbDecade, 0.0, dbSort, it, 1)
                }
            },
            placeholder = { Text("Search movies, web series, IMDb titles...") },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null, tint = MxTextMuted) },
            trailingIcon = {
                if (uiState.movieSearchQuery.isNotEmpty()) {
                    IconButton(onClick = {
                        onSearchMovies("")
                        if (explorerMode) {
                            dbPage = 1
                            onQueryDatabase(dbCategory, dbDecade, 0.0, dbSort, "", 1)
                        }
                    }) {
                        Icon(Icons.Filled.Close, contentDescription = "Clear search", tint = MxTextMuted)
                    }
                }
            },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 6.dp)
                .testTag("movies_search_input")
        )

        if (uiState.moviesLoading || uiState.movieSearching || uiState.dbQueryLoading) {
            LinearProgressIndicator(
                color = MxAmber,
                trackColor = MxSurface2,
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
            )
        }

        when {
            !explorerMode && uiState.movieSearchQuery.trim().length >= 2 -> {
                if (uiState.movieSearchResults.isEmpty() && !uiState.movieSearching) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("No movies matched \"${uiState.movieSearchQuery}\"", color = MxTextMuted)
                    }
                } else {
                    LazyVerticalGrid(
                        columns = GridCells.Adaptive(116.dp),
                        contentPadding = PaddingValues(16.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.fillMaxSize()
                    ) {
                        items(uiState.movieSearchResults, key = { it.id }) { movie ->
                            MoviePosterCard(movie = movie, onClick = { onOpenMovie(movie) })
                        }
                    }
                }
            }

            explorerMode -> {
                Column(modifier = Modifier.fillMaxSize()) {
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(DB_CATEGORIES) { (wire, label) ->
                            FilterChip(
                                selected = dbCategory == wire,
                                onClick = { dbCategory = wire; dbPage = 1 },
                                label = { Text(label) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = MxAmber.copy(alpha = 0.2f),
                                    selectedLabelColor = MxAmber
                                )
                            )
                        }
                    }
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(DB_DECADES) { (wire, label) ->
                            FilterChip(
                                selected = dbDecade == wire,
                                onClick = { dbDecade = wire; dbPage = 1 },
                                label = { Text(label) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = MxCyan.copy(alpha = 0.18f),
                                    selectedLabelColor = MxCyan
                                )
                            )
                        }
                        items(DB_SORTS) { (wire, label) ->
                            FilterChip(
                                selected = dbSort == wire,
                                onClick = { dbSort = wire; dbPage = 1 },
                                label = { Text(label) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = MxEmerald.copy(alpha = 0.18f),
                                    selectedLabelColor = MxEmerald
                                )
                            )
                        }
                    }
                    val dbRes = uiState.dbQueryResult
                    if (dbRes != null) {
                        LazyVerticalGrid(
                            columns = GridCells.Adaptive(116.dp),
                            contentPadding = PaddingValues(16.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            items(dbRes.items, key = { it.id }) { movie ->
                                MoviePosterCard(movie = movie, onClick = { onOpenMovie(movie) })
                            }
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(MxSurface1)
                                .padding(horizontal = 16.dp, vertical = 8.dp)
                        ) {
                            OutlinedButton(
                                onClick = { if (dbPage > 1) dbPage-- },
                                enabled = dbPage > 1
                            ) { Text("Prev") }
                            Text(
                                text = "Page ${dbRes.page} / ${maxOf(1, dbRes.totalPages)} (${dbRes.total})",
                                color = MxTextSecondary,
                                style = MaterialTheme.typography.bodySmall
                            )
                            OutlinedButton(
                                onClick = { if (dbRes.hasMore) dbPage++ },
                                enabled = dbRes.hasMore
                            ) { Text("Next") }
                        }
                    }
                }
            }

            else -> {
                val home = uiState.moviesHome
                LazyColumn(
                    contentPadding = PaddingValues(bottom = 24.dp),
                    verticalArrangement = Arrangement.spacedBy(16.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    // Hero Spotlight
                    val hero = home?.heroBanners?.firstOrNull()
                    if (hero != null) {
                        item {
                            HeroBannerCard(movie = hero, onClick = { onOpenMovie(hero) })
                        }
                    }

                    // Continue Watching Movies
                    if (continueMovies.isNotEmpty()) {
                        item {
                            MovieSectionRow(
                                title = "Continue Watching",
                                subtitle = "Resume where you paused",
                                movies = continueMovies,
                                onOpenMovie = onOpenMovie
                            )
                        }
                    }

                    // Dynamic Sections
                    if (home != null) {
                        items(home.sections, key = { it.id }) { sec ->
                            if (sec.movies.isNotEmpty()) {
                                MovieSectionRow(
                                    title = sec.title,
                                    subtitle = sec.subtitle,
                                    movies = sec.movies,
                                    onOpenMovie = onOpenMovie
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HeroBannerCard(movie: MovieCatalogItem, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        border = BorderStroke(1.dp, MxBorder),
        color = MxSurface1,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .height(210.dp)
            .clickable(onClick = onClick)
            .testTag("movies_hero_banner")
    ) {
        Box(modifier = Modifier.fillMaxSize()) {
            val img = movie.backgroundUrl ?: movie.posterUrl
            if (!img.isNullOrBlank()) {
                AsyncImage(
                    model = img,
                    contentDescription = movie.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            listOf(Color.Transparent, Color.Black.copy(alpha = 0.88f))
                        )
                    )
            )
            Column(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .padding(16.dp)
            ) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    Surface(color = MxAmber, shape = CircleShape) {
                        Text(
                            text = movie.qualityBadge ?: "FEATURED",
                            color = MxCanvas,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                        )
                    }
                    movie.imdbRating?.let { r ->
                        Text("★ $r", color = MxAmber, style = MaterialTheme.typography.labelMedium)
                    }
                    movie.releaseYear?.let { y ->
                        Text(y, color = MxTextSecondary, style = MaterialTheme.typography.labelMedium)
                    }
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    text = movie.name,
                    color = Color.White,
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Spacer(Modifier.height(8.dp))
                Button(
                    onClick = onClick,
                    colors = ButtonDefaults.buttonColors(containerColor = MxAmber, contentColor = MxCanvas),
                    contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp)
                ) {
                    Icon(Icons.Filled.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Explore & Stream")
                }
            }
        }
    }
}

@Composable
private fun MovieSectionRow(
    title: String,
    subtitle: String?,
    movies: List<MovieCatalogItem>,
    onOpenMovie: (MovieCatalogItem) -> Unit
) {
    Column {
        Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
            Text(title, color = MxTextPrimary, style = MaterialTheme.typography.titleMedium)
            subtitle?.takeIf { it.isNotBlank() }?.let {
                Text(it, color = MxTextMuted, style = MaterialTheme.typography.bodySmall)
            }
        }
        Spacer(Modifier.height(6.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            items(movies, key = { it.id }) { m ->
                MoviePosterCard(
                    movie = m,
                    onClick = { onOpenMovie(m) },
                    modifier = Modifier.width(126.dp)
                )
            }
        }
    }
}

@Composable
private fun MoviePosterCard(
    movie: MovieCatalogItem,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clickable(onClick = onClick)
            .testTag("movie_card_${movie.id}")
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(12.dp))
                .background(MxSurface2)
        ) {
            if (!movie.posterUrl.isNullOrBlank()) {
                AsyncImage(
                    model = movie.posterUrl,
                    contentDescription = movie.name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
            } else {
                Icon(
                    imageVector = Icons.Filled.Movie,
                    contentDescription = movie.name,
                    tint = MxAmber,
                    modifier = Modifier.align(Alignment.Center).size(36.dp)
                )
            }
            movie.imdbRating?.takeIf { it.isNotBlank() }?.let { r ->
                Surface(
                    color = Color.Black.copy(alpha = 0.72f),
                    shape = RoundedCornerShape(6.dp),
                    modifier = Modifier.align(Alignment.TopEnd).padding(6.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp)
                    ) {
                        Icon(Icons.Filled.Star, contentDescription = null, tint = MxAmber, modifier = Modifier.size(11.dp))
                        Spacer(Modifier.width(2.dp))
                        Text(r, color = Color.White, style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            if (movie.progressPercent > 0) {
                LinearProgressIndicator(
                    progress = { (movie.progressPercent / 100f).coerceIn(0f, 1f) },
                    color = MxAmber,
                    trackColor = Color.Black.copy(alpha = 0.4f),
                    modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(3.dp)
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = movie.name,
            color = MxTextPrimary,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            text = listOfNotNull(movie.releaseYear, movie.audioBadge ?: if (movie.hasTamilAudio) "Tamil" else null).joinToString(" · "),
            color = MxTextMuted,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
