
import streamlit as st
import pickle
import pandas as pd
import requests
import os
from pathlib import Path
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.neighbors import NearestNeighbors

# Page configuration
st.set_page_config(
    page_title="Movie Recommender System",
    page_icon="🎬",
    layout="wide"
)

BASE_DIR = Path(__file__).parent

# Load TMDB API key securely
try:
    TMDB_API_KEY = st.secrets["TMDB_API_KEY"]
except Exception:
    TMDB_API_KEY = os.getenv("TMDB_API_KEY", "")


# Load movie data
@st.cache_resource
def load_movies():
    possible_files = ["movie_dict.pkl", "movie_list.pkl"]

    for filename in possible_files:
        file_path = BASE_DIR / filename

        if file_path.exists():
            with open(file_path, "rb") as file:
                data = pickle.load(file)

            if isinstance(data, pd.DataFrame):
                df = data
            else:
                df = pd.DataFrame(data)

            required_columns = ["title", "movie_id", "tags"]

            for column in required_columns:
                if column not in df.columns:
                    raise ValueError(
                        f"Required column '{column}' is missing "
                        f"from {filename}"
                    )

            return df.reset_index(drop=True)

    raise FileNotFoundError(
        "Neither movie_dict.pkl nor movie_list.pkl was found."
    )


movies = load_movies()


# Build recommendation model without similarity.pkl
@st.cache_resource
def build_model():

    vectorizer = CountVectorizer(max_features=5000)

    vectors = vectorizer.fit_transform(
        movies["tags"].fillna("")
    )

    model = NearestNeighbors(
        metric="cosine",
        algorithm="brute"
    )

    model.fit(vectors)

    return vectorizer, model


vectorizer, model = build_model()


# Fetch movie poster from TMDB
@st.cache_data(ttl=3600)
def fetch_poster(movie_id):

    if not TMDB_API_KEY:
        return None

    url = f"https://api.themoviedb.org/3/movie/{movie_id}"

    try:
        response = requests.get(
            url,
            params={
                "api_key": TMDB_API_KEY,
                "language": "en-US"
            },
            timeout=10
        )

        response.raise_for_status()

        data = response.json()
        poster_path = data.get("poster_path")

        if poster_path:
            return (
                "https://image.tmdb.org/t/p/w500"
                + poster_path
            )

    except requests.RequestException:
        return None

    return None


# Recommendation function
def recommend(movie):

    movie_index = movies[
        movies["title"] == movie
    ].index[0]

    movie_tags = movies.iloc[movie_index]["tags"]

    movie_vector = vectorizer.transform([movie_tags])

    distances, indices = model.kneighbors(
        movie_vector,
        n_neighbors=min(6, len(movies))
    )

    recommended_movies = []

    for index in indices[0]:

        if index == movie_index:
            continue

        recommended_movies.append(index)

        if len(recommended_movies) == 5:
            break

    return recommended_movies


# Main application
st.title("🎬 Movie Recommender System")

st.write(
    "Discover movies similar to your favourite movie!"
)

st.divider()

selected_movie = st.selectbox(
    "Select a Movie",
    movies["title"].values
)

if st.button("Recommend Movies", type="primary"):

    recommendations = recommend(selected_movie)

    st.subheader("Recommended Movies")

    columns = st.columns(5)

    for i, movie_index in enumerate(recommendations):

        movie_name = movies.iloc[movie_index]["title"]
        movie_id = movies.iloc[movie_index]["movie_id"]

        poster = fetch_poster(movie_id)

        with columns[i]:
            st.write(f"**{movie_name}**")

            if poster:
                st.image(poster, use_container_width=True)
            else:
                st.caption("Poster unavailable")

if not TMDB_API_KEY:
    st.info(
        "Movie recommendations work without an API key. "
        "Add your TMDB API key in Streamlit Secrets to display posters."
    )
