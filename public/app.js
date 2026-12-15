(() => {
  const movieInput = document.getElementById("movie-search");
  const clearBtn = document.getElementById("clear-btn");
  const dropdown = document.getElementById("movie-dropdown");
  const recommendForm = document.getElementById("recommend-form");
  const recommendBtn = document.getElementById("recommend-btn");
  const btnLabel = recommendBtn.querySelector(".btn-label");
  const btnSpinner = recommendBtn.querySelector(".btn-spinner");
  const alertBanner = document.getElementById("alert-banner");
  const resultsSection = document.getElementById("results-section");
  const resultsTitle = document.getElementById("results-title");
  const resultsSubtitle = document.getElementById("results-subtitle");
  const resultsGrid = document.getElementById("results-grid");
  const statusPill = document.getElementById("api-status");
  const statusText = document.getElementById("api-status-text");
  const quickPickButtons = document.querySelectorAll(".chip[data-movie]");

  let allMovies = [];
  let filteredMovies = [];
  let activeIndex = -1;
  let isLoading = false;

  const MAX_DROPDOWN_ITEMS = 60;

  function showAlert(message, type = "error") {
    alertBanner.textContent = message;
    alertBanner.className = `alert ${type}`;
  }

  function clearAlert() {
    alertBanner.textContent = "";
    alertBanner.className = "alert hidden";
  }

  function setStatus(state, text) {
    statusPill.className = `status-pill ${state}`;
    statusText.textContent = text;
  }

  function setLoading(loading) {
    isLoading = loading;
    recommendBtn.disabled = loading || !movieInput.value.trim();
    movieInput.disabled = loading && allMovies.length === 0;
    btnSpinner.classList.toggle("hidden", !loading);
    btnLabel.textContent = loading ? "Finding Movies…" : "Recommend Movies";
  }

  function renderSkeletons() {
    resultsSection.classList.remove("hidden");
    resultsTitle.textContent = "Recommended Movies";
    resultsSubtitle.textContent = "Finding closest matches…";
    resultsGrid.innerHTML = "";

    for (let i = 0; i < 5; i += 1) {
      const card = document.createElement("div");
      card.className = "skeleton-card";
      card.innerHTML = `
        <div class="skeleton-poster"></div>
        <div class="skeleton-line"></div>
      `;
      resultsGrid.appendChild(card);
    }
  }

  function openDropdown() {
    if (allMovies.length === 0) return;
    dropdown.classList.remove("hidden");
    movieInput.setAttribute("aria-expanded", "true");
  }

  function closeDropdown() {
    dropdown.classList.add("hidden");
    movieInput.setAttribute("aria-expanded", "false");
    activeIndex = -1;
  }

  function updateClearButton() {
    clearBtn.classList.toggle("hidden", !movieInput.value);
    recommendBtn.disabled = isLoading || !movieInput.value.trim();
  }

  function renderDropdown(query = "") {
    const normalized = query.trim().toLowerCase();
    filteredMovies = normalized
      ? allMovies.filter((title) => title.toLowerCase().includes(normalized))
      : allMovies;

    const visible = filteredMovies.slice(0, MAX_DROPDOWN_ITEMS);
    dropdown.innerHTML = "";
    activeIndex = -1;

    if (visible.length === 0) {
      const empty = document.createElement("li");
      empty.className = "dropdown-empty";
      empty.textContent = "No matching movies found";
      dropdown.appendChild(empty);
      return;
    }

    visible.forEach((title, idx) => {
      const item = document.createElement("li");
      item.className = "dropdown-item";
      item.setAttribute("role", "option");
      item.textContent = title;
      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
        selectMovie(title);
      });
      item.addEventListener("mouseenter", () => {
        setActiveItem(idx);
      });
      dropdown.appendChild(item);
    });
  }

  function setActiveItem(index) {
    const items = dropdown.querySelectorAll(".dropdown-item");
    items.forEach((el) => el.classList.remove("active"));
    if (index >= 0 && index < items.length) {
      activeIndex = index;
      items[index].classList.add("active");
      items[index].scrollIntoView({ block: "nearest" });
    }
  }

  function selectMovie(title) {
    movieInput.value = title;
    updateClearButton();
    closeDropdown();
  }

  function resolveMovieTitle(rawInput) {
    const trimmed = rawInput.trim();
    if (!trimmed) return "";
    const exact = allMovies.find((m) => m.toLowerCase() === trimmed.toLowerCase());
    if (exact) return exact;
    const partial = allMovies.find((m) => m.toLowerCase().includes(trimmed.toLowerCase()));
    return partial || trimmed;
  }

  function createFallbackPoster(title) {
    const fallback = document.createElement("div");
    fallback.className = "poster-fallback";
    fallback.innerHTML = `
      <span class="poster-fallback-icon" aria-hidden="true">🎞️</span>
      <span>Poster unavailable</span>
    `;
    fallback.setAttribute("aria-label", `${title} poster unavailable`);
    return fallback;
  }

  function renderRecommendations(data) {
    const { selected_movie: selectedMovie, recommendations, tmdb_configured: tmdbConfigured } = data;
    resultsSection.classList.remove("hidden");
    resultsTitle.textContent = "Recommended Movies";
    resultsSubtitle.textContent = `Because you liked "${selectedMovie}"`;
    resultsGrid.innerHTML = "";

    if (!tmdbConfigured) {
      showAlert(
        "Recommendations loaded! Add TMDB_API_KEY in your environment variables to display movie posters.",
        "info"
      );
    }

    recommendations.forEach((movie, idx) => {
      const card = document.createElement("article");
      card.className = "movie-card";

      const posterFrame = document.createElement("div");
      posterFrame.className = "poster-frame";

      const rank = document.createElement("span");
      rank.className = "card-rank";
      rank.textContent = `#${idx + 1}`;
      posterFrame.appendChild(rank);

      if (movie.poster_url) {
        const img = document.createElement("img");
        img.src = movie.poster_url;
        img.alt = `${movie.title} poster`;
        img.loading = "lazy";
        img.addEventListener("error", () => {
          img.replaceWith(createFallbackPoster(movie.title));
        });
        posterFrame.appendChild(img);
      } else {
        posterFrame.appendChild(createFallbackPoster(movie.title));
      }

      const body = document.createElement("div");
      body.className = "card-body";

      const titleEl = document.createElement("h4");
      titleEl.className = "card-title";
      titleEl.textContent = movie.title;

      const similarBtn = document.createElement("button");
      similarBtn.type = "button";
      similarBtn.className = "card-action";
      similarBtn.textContent = "Find similar →";
      similarBtn.addEventListener("click", () => {
        selectMovie(movie.title);
        requestRecommendations(movie.title);
      });

      body.appendChild(titleEl);
      body.appendChild(similarBtn);

      card.appendChild(posterFrame);
      card.appendChild(body);
      resultsGrid.appendChild(card);
    });
  }

  async function requestRecommendations(rawTitle) {
    const movieTitle = resolveMovieTitle(rawTitle);
    if (!movieTitle) {
      showAlert("Please select or enter a movie title first.", "error");
      return;
    }

    movieInput.value = movieTitle;
    updateClearButton();
    closeDropdown();
    clearAlert();
    setLoading(true);
    renderSkeletons();

    try {
      const response = await fetch("/api/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ movie: movieTitle }),
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.detail || `Request failed (${response.status})`);
      }

      renderRecommendations(data);
    } catch (err) {
      resultsSection.classList.add("hidden");
      showAlert(err.message || "Could not fetch recommendations. Please try again.", "error");
    } finally {
      setLoading(false);
    }
  }

  async function initialize() {
    try {
      const [healthRes, moviesRes] = await Promise.all([
        fetch("/api/health"),
        fetch("/api/movies"),
      ]);

      if (!healthRes.ok || !moviesRes.ok) {
        throw new Error("Backend API is unavailable.");
      }

      const healthData = await healthRes.json();
      const moviesData = await moviesRes.json();

      allMovies = Array.isArray(moviesData.movies) ? moviesData.movies : [];
      movieInput.disabled = false;
      movieInput.placeholder = `Search ${allMovies.length.toLocaleString()} movies (e.g. Avatar)…`;
      setStatus("ready", `Ready • ${healthData.movies_loaded.toLocaleString()} movies`);
      renderDropdown("");
      updateClearButton();
    } catch (err) {
      setStatus("error", "API Offline");
      movieInput.placeholder = "Unable to load movies";
      showAlert(err.message || "Failed to connect to the recommendation API.", "error");
    }
  }

  movieInput.addEventListener("focus", () => {
    renderDropdown(movieInput.value);
    openDropdown();
  });

  movieInput.addEventListener("input", () => {
    updateClearButton();
    renderDropdown(movieInput.value);
    openDropdown();
  });

  movieInput.addEventListener("keydown", (e) => {
    const items = dropdown.querySelectorAll(".dropdown-item");
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (dropdown.classList.contains("hidden")) {
        openDropdown();
      }
      if (items.length > 0) {
        setActiveItem((activeIndex + 1) % items.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length > 0) {
        setActiveItem(activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
      }
    } else if (e.key === "Enter") {
      if (!dropdown.classList.contains("hidden") && activeIndex >= 0 && items[activeIndex]) {
        e.preventDefault();
        selectMovie(items[activeIndex].textContent);
      }
    } else if (e.key === "Escape") {
      closeDropdown();
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".combobox-wrapper")) {
      closeDropdown();
    }
  });

  clearBtn.addEventListener("click", () => {
    movieInput.value = "";
    updateClearButton();
    renderDropdown("");
    movieInput.focus();
    openDropdown();
  });

  recommendForm.addEventListener("submit", (e) => {
    e.preventDefault();
    requestRecommendations(movieInput.value);
  });

  quickPickButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const title = btn.getAttribute("data-movie");
      if (title) {
        selectMovie(title);
        requestRecommendations(title);
      }
    });
  });

  initialize();
})();
