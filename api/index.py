from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
import os
from pathlib import Path
import pickle
import time
from typing import Optional

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import pandas as pd
from pydantic import BaseModel, Field
import requests
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.neighbors import NearestNeighbors

BASE_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = BASE_DIR / "public"

TMDB_API_KEY = os.getenv("TMDB_API_KEY", "").strip()
POSTER_CACHE_TTL_SECONDS = 3600
_poster_cache: dict[int, tuple[Optional[str], float]] = {}

app = FastAPI(
    title="Movie Recommender System API",
    description="Content-based movie recommendation API powered by FastAPI.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


class RecommendRequest(BaseModel):
    movie: str = Field(..., min_length=1, description="Exact movie title to get recommendations for.")


class MovieRecommendation(BaseModel):
    title: str
    movie_id: int
    poster_url: Optional[str] = None


class RecommendResponse(BaseModel):
    selected_movie: str
    recommendations: list[MovieRecommendation]
    tmdb_configured: bool


@lru_cache(maxsize=1)
def load_movies() -> pd.DataFrame:
    """Load movie metadata from the preserved pickle file."""
    for filename in ["movie_dict.pkl", "movie_list.pkl"]:
        file_path = BASE_DIR / filename
        if file_path.exists():
            with open(file_path, "rb") as file:
                data = pickle.load(file)

            df = data if isinstance(data, pd.DataFrame) else pd.DataFrame(data)
            required_columns = ["title", "movie_id", "tags"]
            for column in required_columns:
                if column not in df.columns:
                    raise ValueError(f"Missing column: {column}")

            return df.reset_index(drop=True)

    raise FileNotFoundError("Movie data file not found.")


@lru_cache(maxsize=1)
def build_model() -> tuple[CountVectorizer, NearestNeighbors]:
    """Build the exact CountVectorizer + cosine NearestNeighbors model from app.py."""
    movies = load_movies()
    vectorizer = CountVectorizer(max_features=5000)
    vectors = vectorizer.fit_transform(movies["tags"].fillna(""))

    model = NearestNeighbors(metric="cosine", algorithm="brute")
    model.fit(vectors)
    return vectorizer, model


def fetch_poster(movie_id: int) -> Optional[str]:
    """Fetch a movie poster URL from TMDB with a 1-hour in-memory cache."""
    api_key = os.getenv("TMDB_API_KEY", "").strip() or TMDB_API_KEY
    if not api_key:
        return None

    now = time.time()
    cached = _poster_cache.get(movie_id)
    if cached is not None:
        cached_url, expires_at = cached
        if now < expires_at:
            return cached_url

    url = f"https://api.themoviedb.org/3/movie/{int(movie_id)}"
    try:
        response = requests.get(
            url,
            params={"api_key": api_key, "language": "en-US"},
            timeout=10,
        )
        response.raise_for_status()
        data = response.json()
        poster_path = data.get("poster_path")
        poster_url = f"https://image.tmdb.org/t/p/w500{poster_path}" if poster_path else None
        _poster_cache[movie_id] = (poster_url, now + POSTER_CACHE_TTL_SECONDS)
        return poster_url
    except requests.RequestException:
        return None


def recommend_indices(movie_title: str) -> list[int]:
    """Return indices of the 5 most similar movies using the original algorithm."""
    movies = load_movies()
    matches = movies[movies["title"] == movie_title]
    if matches.empty:
        raise KeyError(f"Movie not found: {movie_title}")

    movie_index = matches.index[0]
    vectorizer, model = build_model()

    movie_vector = vectorizer.transform([str(movies.iloc[movie_index]["tags"] or "")])
    _, indices = model.kneighbors(movie_vector, n_neighbors=min(6, len(movies)))

    recommended_movies: list[int] = []
    for index in indices[0]:
        if index == movie_index:
            continue
        recommended_movies.append(int(index))
        if len(recommended_movies) == 5:
            break

    return recommended_movies


@app.get("/api/health")
def health_check():
    """Health check endpoint verifying model data readiness."""
    try:
        movies = load_movies()
        build_model()
        api_key = os.getenv("TMDB_API_KEY", "").strip() or TMDB_API_KEY
        return {
            "status": "ok",
            "movies_loaded": int(len(movies)),
            "tmdb_configured": bool(api_key),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/movies")
def get_movies():
    """Return all available movie titles."""
    movies = load_movies()
    titles = movies["title"].astype(str).tolist()
    return {"movies": titles, "count": len(titles)}


@app.post("/api/recommend", response_model=RecommendResponse)
def recommend_movies(payload: RecommendRequest):
    """Return 5 recommended movies and their TMDB poster URLs."""
    movie_title = payload.movie.strip()
    if not movie_title:
        raise HTTPException(status_code=400, detail="Movie title cannot be empty.")

    movies = load_movies()
    try:
        indices = recommend_indices(movie_title)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Movie '{movie_title}' was not found.") from exc

    items = [
        {
            "title": str(movies.iloc[idx]["title"]),
            "movie_id": int(movies.iloc[idx]["movie_id"]),
        }
        for idx in indices
    ]

    with ThreadPoolExecutor(max_workers=5) as executor:
        posters = list(executor.map(lambda item: fetch_poster(item["movie_id"]), items))

    recommendations = [
        MovieRecommendation(
            title=item["title"],
            movie_id=item["movie_id"],
            poster_url=poster,
        )
        for item, poster in zip(items, posters)
    ]

    api_key = os.getenv("TMDB_API_KEY", "").strip() or TMDB_API_KEY
    return RecommendResponse(
        selected_movie=movie_title,
        recommendations=recommendations,
        tmdb_configured=bool(api_key),
    )


if PUBLIC_DIR.exists():
    @app.get("/", include_in_schema=False)
    def serve_index():
        return FileResponse(PUBLIC_DIR / "index.html")

    app.mount("/", StaticFiles(directory=PUBLIC_DIR, html=True), name="public")
