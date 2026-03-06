# Key Code Excerpts: Candidate Set Sharing, Rating Protocol, and Crossover Design

This document provides annotated code excerpts from the main Vue application components
that are **not included as standalone files** in this release (due to their size), but are
critical for understanding the experimental design described in the paper.

All excerpts are taken verbatim from the production codebase.

---

## 1. Within-Subjects Crossover Design and System Order Assignment

**File:** `src/services/systemOrderService.js`

Participants are randomly assigned to one of two orderings at session start. The order is
persisted in `localStorage` so both conditions (single-agent and multi-agent) are served
to the same participant in counterbalanced order.

```javascript
// systemOrderService.js — determineSystemOrder()
export function determineSystemOrder() {
  // If order already exists in localStorage, return it (same participant, same order)
  const existingOrder = localStorage.getItem('systemOrder');
  if (existingOrder) {
    return JSON.parse(existingOrder);
  }

  // Randomly assign ordering: 50% chance of single-agent first vs. multi-agent first
  const isFirstThenSecond = Math.random() >= 0.5;

  const order = {
    isFirstThenSecond,
    currentSystem: isFirstThenSecond ? 'first' : 'second',
    firstCompleted: false,
    secondCompleted: false
  };

  // Persist: both conditions will read the same order object
  localStorage.setItem('systemOrder', JSON.stringify(order));
  return order;
}
```

---

## 2. Candidate Set Generation (First Condition Only) and Persistence

**File:** `src/views/multiagentsstatic.vue` — `generateAgentResponses()` method

The 12-film candidate set is generated **exactly once per participant** (when `isFirstRound === true`).
After generation it is:
1. Saved to Firestore (`recommended_movie_sets` collection) — permanent record
2. Saved to `localStorage` via `saveRecommendedMovies()` — loaded by the second condition

```javascript
// multiagentsstatic.vue — generateAgentResponses()
if (this.isFirstRound) {
  // Step 3: Select 12 movies using the 6+6 algorithm (src/utils/12movies.js)
  const selectedMovies = await selectMoviesForExperiment(
    this.movieDataset,
    userProfile,   // { in_profile_genres: [...] }
    userMessage    // user's stated viewing scenario
  );

  // Persist to Firestore — creates a permanent record keyed to this participant
  await this.saveMovieSetToFirestore(selectedMovies, userProfile, userMessage);

  // Step 4: Generate multi-agent conversation over the selected 12 films
  const agentConversation = await generateAgentConversation(
    selectedMovies,
    this.dynamicAgents,
    this.dynamicUserProfile,
    userMessage
  );

  // ... display conversation ...

  // Step 6: Push selected movies to the recommendation sidebar
  this.addMoviesToRecommendations(selectedMovies);

  // Mark as done — subsequent turns will NOT re-run selectMoviesForExperiment
  this.isFirstRound = false;
}
```

```javascript
// multiagentsstatic.vue — saveRecommendedMovies() and loadRecommendedMovies()
// Called at session end / session start respectively, ensuring the second
// condition receives the identical candidate set.

saveRecommendedMovies() {
  localStorage.setItem('recommendedMovies', JSON.stringify(this.recommendedMovies));
},

loadRecommendedMovies() {
  const saved = localStorage.getItem('recommendedMovies');
  if (saved) {
    this.recommendedMovies = JSON.parse(saved);
  }
},
```

**Design rationale:** The `isFirstRound` flag ensures `selectMoviesForExperiment` is
called at most once per participant. When the participant enters the second experimental
condition, `loadRecommendedMovies()` restores the previously generated set from
`localStorage` instead of generating a new one. This guarantees that both the single-agent
and multi-agent conditions present the identical 12-film candidate set to each participant,
enabling a clean within-subjects comparison where any observed diversity difference is
attributable solely to the dialogue framing, not to differences in the candidate pool.

---

## 3. Movie Rating Protocol

**File:** `src/views/multiagentsstatic.vue` — `canProceed` computed property and `rateMovie()` method

### 3.1 Gating Logic: 4–6 Rated Films + Minimum 5 Conversation Rounds

```javascript
// multiagentsstatic.vue — computed properties
canProceed() {
  // Gate 1: minimum conversation engagement
  const hasEnoughMessages = this.userMessageCount >= this.minRequiredMessages; // minRequiredMessages = 5

  // Gate 2: watchlist + rating requirement (4 to 6 films)
  const ratedMoviesCount = Object.keys(this.movieRatings).length;
  const hasEnoughRatings = ratedMoviesCount >= 4 && ratedMoviesCount <= 6;

  return hasEnoughMessages && hasEnoughRatings;
},

ratedMoviesCount() {
  return Object.keys(this.movieRatings).length;
},

needRatingReminder() {
  // Show reminder if conversation threshold is met but rating threshold is not
  return this.userMessageCount >= this.minRequiredMessages &&
         (this.ratedMoviesCount < 4 || this.ratedMoviesCount > 6);
},
```

### 3.2 Rating Storage and Logging

```javascript
// multiagentsstatic.vue — rateMovie()
async rateMovie(movie, rating) {
  const movieTitle = typeof movie === 'string' ? movie : movie.title;

  // Update in-memory ratings object (1–5 integer scale)
  this.movieRatings[movieTitle] = rating;

  // Persist locally so ratings survive page refresh
  localStorage.setItem('movieRatings', JSON.stringify(this.movieRatings));

  // Update the movie card's displayed star rating
  const movieObj = this.recommendedMovies.find(m => m.title === movieTitle);
  if (movieObj) {
    movieObj.userRating = rating;
  }

  // Log rating event to Firestore for post-hoc diversity analysis
  await logUserEvent('movie_rating', {
    movieTitle,
    rating,
    totalRatedMovies: Object.keys(this.movieRatings).length,
    profileId: this.profileId
  });
},
```

### 3.3 Watchlist Gating (Two-Step Rating)

Participants must first click **"Add to Watchlist"** before the star-rating widget for a
film becomes active. This two-step design prevents accidental ratings and records the
watchlist selection as a separate engagement signal.

```javascript
// multiagentsstatic.vue — toggleWatchlist()
toggleWatchlist(movie) {
  const movieTitle = typeof movie === 'string' ? movie : movie.title;
  const movieObj = this.recommendedMovies.find(m => m.title === movieTitle);

  if (movieObj) {
    movieObj.inWatchlist = !movieObj.inWatchlist;

    // Enforce max watchlist size of 6 (= upper bound of rating requirement)
    const watchlistCount = this.recommendedMovies.filter(m => m.inWatchlist).length;
    if (watchlistCount > 6) {
      movieObj.inWatchlist = false; // Revert if cap exceeded
      return;
    }

    localStorage.setItem('watchlist', JSON.stringify(
      this.recommendedMovies.filter(m => m.inWatchlist).map(m => m.title)
    ));

    logUserEvent('watchlist_toggle', {
      movieTitle,
      action: movieObj.inWatchlist ? 'added' : 'removed',
      profileId: this.profileId
    });
  }
},
```

**Summary of rating protocol:**

| Parameter | Value |
|---|---|
| Rating scale | 1–5 stars (integer) |
| Minimum rated films to proceed | 4 |
| Maximum films in watchlist / rated | 6 |
| Minimum conversation turns required | 5 |
| Pre-condition for rating | Film must be added to watchlist first |
| Persistence | `localStorage` + Firestore event log |

---

## 4. Firestore Data Schema for Post-hoc Diversity Analysis

Each participant's rated movie set is reconstructable from two Firestore collections:

### `recommended_movie_sets` (written once per participant)
```json
{
  "participantId": "user_abc123",
  "userQuery": "movie night with friends",
  "userProfile": { "in_profile_genres": ["Comedy", "Action"] },
  "inProfileMovies": [
    { "tconst": "tt0110912", "primaryTitle": "Pulp Fiction",
      "genres": "Crime,Drama", "targetGenre": "Crime" }
  ],
  "outOfProfileMovies": [
    { "tconst": "tt0133093", "primaryTitle": "The Matrix",
      "genres": "Action,Sci-Fi", "targetGenre": "Sci-Fi" }
  ],
  "timestamp": "2024-..."
}
```

### `user_events` (written per rating action)
```json
{
  "eventType": "movie_rating",
  "participantId": "user_abc123",
  "condition": "multi-agent",
  "movieTitle": "The Matrix",
  "rating": 4,
  "totalRatedMovies": 3,
  "timestamp": "2024-..."
}
```

Joining these two collections on `participantId` + `movieTitle` gives the full genre
composition of each participant's rated set, enabling computation of H', Simpson's (1−D),
and ILD via `analysis/diversity_metrics.py`.
