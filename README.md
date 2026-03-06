# Multi-Agent Movie Recommendation System — Core Implementation

This repository contains the core algorithmic components of the multi-agent conversational recommendation system described in the paper. It is released for reproducibility purposes.

**Reproducibility quick links:**
[LLM config](config.js) · [Movie selection algorithm](utils/12movies.js) · [Diversity metrics script](analysis/diversity_metrics.py) · [Design code excerpts](docs/key_code_excerpts.md)

---

## Repository Structure

```
anonymous_release/
├── config.js                        # LLM API configuration (set your key via .env)
├── utils/
│   ├── 12movies.js                  # Candidate movie selection algorithm (6+6 in/off-profile)
│   ├── agentProfileGenerator.js     # Controlled-similarity agent profile generation
│   ├── response2-1.js               # Multi-agent: Round 1 parallel adversarial pitches
│   ├── response2-2.js               # Multi-agent: Round 2 follow-up responses
│   └── response3-1-2.js             # Multi-agent: Single-call full conversation script
├── data/
│   ├── agent_profiles.json          # Fixed agent persona definitions (4 roles)
│   └── analyze_genres.py            # IMDb genre distribution analysis script
├── analysis/
│   └── diversity_metrics.py         # Post-hoc Shannon H', Simpson (1-D), and ILD computation
├── docs/
│   └── key_code_excerpts.md         # Annotated excerpts: crossover design, candidate sharing, rating protocol
└── README.md
```

---

## Component Descriptions

### `utils/12movies.js` — Candidate Movie Selection
Implements the **6 in-profile + 6 off-profile** movie selection algorithm:
1. Filters the IMDb corpus by `titleType`, `isAdult`, `startYear ≥ 1970`, and a 21-genre whitelist
2. Randomly samples 2 in-profile genres (from user's stated preferences) and 2 off-profile genres
3. Picks 3 films per genre via Fisher-Yates shuffle (no fixed seed)
4. Validates all 12 films against the user's viewing scenario using an LLM Guard call (`temperature=0.1`)
5. Replaces rejected films iteratively; genre-level circuit-breaker triggers after ≥ 3 consecutive rejections (max 15 iterations total)

**Main export:** `selectMoviesForExperiment(movieDataset, userProfile, userScenario)`

---

### `utils/agentProfileGenerator.js` — Controlled-Similarity Agent Profile Generation
Generates three agent profiles from a user's questionnaire data, each matching the user on **exactly one** of three dimensions:

| Agent | Match Dimension | Mismatches On |
|---|---|---|
| Agent A (Alex) | Demographics | Interests, Personality |
| Agent B (Ben) | Interests | Demographics, Personality |
| Agent C (Casey) | Personality | Demographics, Interests |

Uses the TIPI (Ten-Item Personality Inventory) scoring to compute Big Five personality scores from raw questionnaire responses.

**Main export:** `generateAgentProfiles(userInputProfile)`

---

### `utils/response2-1.js` — Round 1: Parallel Adversarial Pitches
Generates three **independent, parallel** persuasive pitches via separate LLM calls:
- **Agent B**: Champions all 6 in-profile movies, argues for sticking with proven genre preferences
- **Agent A**: Champions off-profile movies 1–4, argues from shared demographic background
- **Agent C**: Presents a balanced view leaning toward exploration, arguing from shared personality

Each agent's assigned movie subset is determined at prompt-construction time — not by the LLM.

**Main export:** `generateAgentConversation(movieData, agentProfiles, userProfile, userScenario)`

---

### `utils/response2-2.js` — Round 2: Follow-up Responses
Generates three independent follow-up agent responses for subsequent conversation turns, incorporating the Round 1 conversation history as context.

**Main export:** `generateSecondRoundResponse(userMessage, messageGroups, agentProfilesData)`

---

### `utils/response3-1-2.js` — Single-Call Full Conversation Script
Alternative implementation: generates the entire multi-turn agent conversation in **one LLM API call** using a structured "mega-prompt". Produces a JSON array of dialogue turns covering all 12 candidate films across 6–8 conversation turns.

LLM parameters: `temperature=0.75`, `max_tokens=2048`, `response_format: json_object`

**Main export:** `generateAgentConversation(movieData, agentProfiles, userProfile, userScenario)`

---

### `data/agent_profiles.json`
Defines four fixed agent personas used in the static multi-agent condition:
- **Film Critic** — analytical, emphasises cinematic craft
- **Indie Enthusiast** — champions lesser-known and art-house films
- **Blockbuster Fan** — advocates mainstream, high-entertainment films
- **Moderator** — facilitates discussion and synthesises perspectives

---

### `data/analyze_genres.py` — IMDb Genre Distribution Analysis
Reads a filtered IMDb TSV file and computes the genre frequency distribution. Used to derive the 21-genre whitelist.

```bash
python data/analyze_genres.py path/to/title.basics.movie.filtered.tsv
```

---

## Setup

### Prerequisites
- Node.js ≥ 18
- A [DeepSeek API](https://platform.deepseek.com/) key (or any OpenAI-compatible API)

### Configuration
Create a `.env` file in the project root:

```
VITE_API_KEY=your_deepseek_api_key
VITE_BASE_URL=https://api.deepseek.com/v1
VITE_MODEL=deepseek-chat
VITE_API_TIMEOUT=60000
```

The `config.js` file reads from these environment variables. **Do not hardcode your API key.**

### IMDb Data
Download the IMDb Non-Commercial Dataset from [https://datasets.imdbws.com/](https://datasets.imdbws.com/) and place `title.basics.tsv` in the `data/` folder. The filtering logic in `12movies.js` operates directly on this file.

---

## LLM Configuration Summary

| Task | Model | Temperature | max_tokens | response_format |
|---|---|---|---|---|
| Scenario-fitness validation (LLM Guard) | deepseek-chat | 0.1 | — | json_object |
| Full conversation script (single-call) | deepseek-chat | 0.75 | 2,048 | json_object |
| Adversarial pitches (parallel) | deepseek-chat | 0.7 | 500 | — |
| Round 2 follow-up responses | deepseek-chat | 0.7 | 800 | — |

---

## Diversity Metrics (Post-hoc Analysis)

All diversity metrics were computed as post-hoc scripts on Firestore-exported data (not included in this repository). Definitions:

**Shannon Entropy:**
$$H' = -\sum_{i=1}^{S} p_i \ln p_i$$

**Simpson's Index:**
$$1 - D = 1 - \sum_{i=1}^{S} p_i^2$$

**Intra-List Diversity (ILD):**
$$\text{ILD} = \frac{1}{\binom{n}{2}} \sum_{i < j} \left(1 - \frac{|G_i \cap G_j|}{|G_i \cup G_j|}\right)$$

where $G_i$ is the genre tag set for film $i$, $p_i$ is the proportion of rated films in genre $i$, and $n$ is the number of rated films per participant (4–6 per session).

---

## Experimental Design: Key Code Excerpts

See `docs/key_code_excerpts.md` for annotated code excerpts covering:

- **Within-subjects crossover assignment** (`systemOrderService.js`): how participants are randomly assigned to condition order and how that order is persisted
- **Candidate set generation and sharing** (`multiagentsstatic.vue`): how the 12-film set is generated once per participant (`isFirstRound` flag) then saved to Firestore + `localStorage` for use by the second condition
- **Movie rating protocol** (`multiagentsstatic.vue`): the two-step watchlist-then-rate mechanism, 1–5 star scale, 4–6 film requirement, and 5-turn conversation minimum
- **Firestore data schema**: how to join `recommended_movie_sets` and `user_events` collections to reconstruct each participant's rated genre set for `analysis/diversity_metrics.py`
