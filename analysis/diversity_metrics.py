#!/usr/bin/env python3
"""
diversity_metrics.py
--------------------
Post-hoc diversity analysis script for the multi-agent movie recommendation experiment.

Computes three genre diversity metrics per participant:
  - Shannon Entropy (H')
  - Simpson's Index (1 - D)
  - Intra-List Diversity (ILD) based on Jaccard distance between genre tag sets

Input:  A CSV or JSON file exported from Firebase Firestore containing per-participant
        movie rating records. Expected schema (one row per rated movie per participant):
          participant_id, condition, movie_title, genres (comma-separated), rating (1-5)

Output: A CSV with per-participant diversity scores, and printed group-level statistics.

Usage:
  python analysis/diversity_metrics.py --input data/ratings_export.csv --output data/diversity_scores.csv
"""

import argparse
import csv
import json
import math
import itertools
from collections import Counter


# ---------------------------------------------------------------------------
# Metric implementations
# ---------------------------------------------------------------------------

def shannon_entropy(genre_list: list[str]) -> float:
    """
    H' = -sum(p_i * ln(p_i))
    Uses the first (primary) genre tag of each film, following standard
    bibliometric diversity measurement practice.
    """
    if not genre_list:
        return 0.0
    counts = Counter(genre_list)
    total = len(genre_list)
    return -sum((c / total) * math.log(c / total) for c in counts.values())


def simpson_index(genre_list: list[str]) -> float:
    """
    1 - D = 1 - sum(p_i^2)
    Robustness check metric.
    """
    if not genre_list:
        return 0.0
    counts = Counter(genre_list)
    total = len(genre_list)
    return 1.0 - sum((c / total) ** 2 for c in counts.values())


def jaccard_distance(set_a: set, set_b: set) -> float:
    """
    Jaccard distance = 1 - |A ∩ B| / |A ∪ B|
    Returns 1.0 if both sets are empty (maximally dissimilar by convention).
    """
    if not set_a and not set_b:
        return 1.0
    intersection = len(set_a & set_b)
    union = len(set_a | set_b)
    return 1.0 - intersection / union


def intra_list_diversity(genre_sets: list[set]) -> float:
    """
    ILD = mean pairwise Jaccard distance over all pairs of rated films.
    ILD = (1 / C(n,2)) * sum_{i<j} jaccard_distance(G_i, G_j)
    Returns 0.0 if fewer than 2 films.
    """
    n = len(genre_sets)
    if n < 2:
        return 0.0
    pairs = list(itertools.combinations(genre_sets, 2))
    return sum(jaccard_distance(a, b) for a, b in pairs) / len(pairs)


# ---------------------------------------------------------------------------
# Data loading helpers
# ---------------------------------------------------------------------------

def parse_genres(genres_str: str) -> list[str]:
    """Parse a comma-separated genre string into a list of stripped tokens."""
    if not genres_str:
        return []
    return [g.strip() for g in genres_str.split(',') if g.strip()]


def load_ratings_csv(filepath: str) -> dict:
    """
    Load a CSV export from Firestore.
    Expected columns: participant_id, condition, movie_title, genres, rating
    Returns: dict mapping participant_id -> list of movie dicts
    """
    participants = {}
    with open(filepath, newline='', encoding='utf-8') as f:
        reader = csv.DictReader(f)
        for row in reader:
            pid = row['participant_id']
            if pid not in participants:
                participants[pid] = {'condition': row.get('condition', ''), 'movies': []}
            participants[pid]['movies'].append({
                'title': row['movie_title'],
                'genres': parse_genres(row['genres']),
                'rating': float(row.get('rating', 0))
            })
    return participants


def load_ratings_json(filepath: str) -> dict:
    """
    Load a JSON export from Firestore.
    Expected structure:
      [{"participant_id": "...", "condition": "...", "movie_title": "...",
        "genres": "Action,Drama", "rating": 4}, ...]
    """
    participants = {}
    with open(filepath, encoding='utf-8') as f:
        records = json.load(f)
    for row in records:
        pid = row['participant_id']
        if pid not in participants:
            participants[pid] = {'condition': row.get('condition', ''), 'movies': []}
        participants[pid]['movies'].append({
            'title': row['movie_title'],
            'genres': parse_genres(row['genres']),
            'rating': float(row.get('rating', 0))
        })
    return participants


# ---------------------------------------------------------------------------
# Per-participant diversity computation
# ---------------------------------------------------------------------------

def compute_diversity_scores(participants: dict) -> list[dict]:
    """
    Compute H', Simpson's (1-D), and ILD for each participant.
    Uses primary genre (first tag) for H' and Simpson; full genre sets for ILD.
    """
    results = []
    for pid, data in participants.items():
        movies = data['movies']
        if not movies:
            continue

        # Primary genres (first tag per film) for H' and Simpson
        primary_genres = [m['genres'][0] for m in movies if m['genres']]

        # Full genre sets per film for ILD
        genre_sets = [set(m['genres']) for m in movies if m['genres']]

        h_prime = shannon_entropy(primary_genres)
        simp = simpson_index(primary_genres)
        ild = intra_list_diversity(genre_sets)

        results.append({
            'participant_id': pid,
            'condition': data['condition'],
            'n_rated': len(movies),
            'shannon_entropy': round(h_prime, 4),
            'simpson_index': round(simp, 4),
            'ild': round(ild, 4),
        })
    return results


# ---------------------------------------------------------------------------
# Group-level statistics
# ---------------------------------------------------------------------------

def group_stats(scores: list[dict], metric: str) -> dict:
    """Compute mean and standard deviation for a metric, grouped by condition."""
    from collections import defaultdict
    groups = defaultdict(list)
    for row in scores:
        groups[row['condition']].append(row[metric])

    stats = {}
    for cond, values in groups.items():
        n = len(values)
        mean = sum(values) / n if n else 0.0
        variance = sum((v - mean) ** 2 for v in values) / n if n > 1 else 0.0
        stats[cond] = {'n': n, 'mean': round(mean, 4), 'sd': round(variance ** 0.5, 4)}
    return stats


# ---------------------------------------------------------------------------
# Output
# ---------------------------------------------------------------------------

def write_csv(scores: list[dict], output_path: str):
    if not scores:
        print("No scores to write.")
        return
    fieldnames = scores[0].keys()
    with open(output_path, 'w', newline='', encoding='utf-8') as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(scores)
    print(f"Per-participant scores written to: {output_path}")


def print_group_summary(scores: list[dict]):
    print("\n=== Group-Level Diversity Summary ===")
    for metric in ('shannon_entropy', 'simpson_index', 'ild'):
        stats = group_stats(scores, metric)
        print(f"\n{metric}:")
        for cond, s in sorted(stats.items()):
            print(f"  {cond:30s}  n={s['n']:3d}  mean={s['mean']:.4f}  sd={s['sd']:.4f}")


# ---------------------------------------------------------------------------
# CLI entry point
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description='Compute genre diversity metrics for the recommendation experiment.')
    parser.add_argument('--input', required=True, help='Path to ratings CSV or JSON export from Firestore')
    parser.add_argument('--output', default='diversity_scores.csv', help='Output CSV path for per-participant scores')
    parser.add_argument('--format', choices=['csv', 'json'], default='csv', help='Input file format (default: csv)')
    args = parser.parse_args()

    print(f"Loading ratings from: {args.input}")
    if args.format == 'json':
        participants = load_ratings_json(args.input)
    else:
        participants = load_ratings_csv(args.input)

    print(f"Loaded {len(participants)} participants.")
    scores = compute_diversity_scores(participants)
    write_csv(scores, args.output)
    print_group_summary(scores)


if __name__ == '__main__':
    main()
