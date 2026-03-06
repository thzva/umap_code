"""
Individual-level diversity metrics for recommended movie ratings.

Metrics computed per user (across q1-q36, their ratings of 36 recommended movies):
  - Shannon Entropy  : diversity of rating distribution (higher = more spread)
  - Simpson Index    : probability two random picks differ (higher = more diverse)
  - Rating StdDev    : spread of ratings (continuous analog of diversity)
  - Rating Range     : max - min rating
  - n_rated          : number of non-missing ratings

Then:
  - Group comparison (Condition A vs B) per metric
  - Distribution plots saved to output/
"""

import ast
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import matplotlib.gridspec as gridspec
from scipy import stats

# ── paths ──────────────────────────────────────────────────────────────────────
DATA_PATH   = ""
OUTPUT_DIR  = ""

RATING_COLS = [f"q{i}" for i in range(1, 37)]   # q1 … q36

# ── helper functions ───────────────────────────────────────────────────────────

def shannon_entropy(ratings: np.ndarray) -> float:
    """Shannon entropy of the rating distribution (bins = integer 1-5)."""
    vals = ratings[~np.isnan(ratings)]
    if len(vals) == 0:
        return np.nan
    counts = np.array([(vals == r).sum() for r in range(1, 6)], dtype=float)
    probs  = counts / counts.sum()
    probs  = probs[probs > 0]
    return float(-np.sum(probs * np.log(probs)))


def simpson_index(ratings: np.ndarray) -> float:
    """Simpson diversity index (1 - D), higher means more diverse."""
    vals = ratings[~np.isnan(ratings)]
    n = len(vals)
    if n < 2:
        return np.nan
    counts = np.array([(vals == r).sum() for r in range(1, 6)], dtype=float)
    D = np.sum(counts * (counts - 1)) / (n * (n - 1))
    return float(1 - D)


def ild_ratings(ratings: np.ndarray) -> float:
    """
    Intra-List Distance (ILD) using absolute rating differences.
    Average pairwise |r_i - r_j| across all movie pairs the user rated.
    Higher = recommendations span a wider quality/preference range.
    """
    vals = ratings[~np.isnan(ratings)]
    n = len(vals)
    if n < 2:
        return np.nan
    diffs = []
    for i in range(n):
        for j in range(i + 1, n):
            diffs.append(abs(vals[i] - vals[j]))
    return float(np.mean(diffs))


# ── load & filter ──────────────────────────────────────────────────────────────
df = pd.read_csv(DATA_PATH)
df = df[df["IQ6"] == 4].reset_index(drop=True)   # attention-check filter
df = df[df["condition"].isin(["A", "B"])].reset_index(drop=True)  # keep A and B only

# cast rating columns to float
for c in RATING_COLS:
    df[c] = pd.to_numeric(df[c], errors="coerce")

# ── compute per-user metrics ───────────────────────────────────────────────────
rows = df[RATING_COLS].values   # shape (N, 36)

df["Shannon_individual"]  = [shannon_entropy(r)  for r in rows]
df["Simpson_individual"]  = [simpson_index(r)    for r in rows]
df["ILD_individual"]      = [ild_ratings(r)      for r in rows]
df["Rating_StdDev"]       = np.nanstd(rows, axis=1, ddof=1)
df["Rating_Range"]        = np.nanmax(rows, axis=1) - np.nanmin(rows, axis=1)
df["n_rated"]             = (~np.isnan(rows)).sum(axis=1)

METRICS = ["Shannon_individual", "Simpson_individual", "ILD_individual",
           "Rating_StdDev", "Rating_Range"]

# ── summary statistics ─────────────────────────────────────────────────────────
print("=" * 70)
print("INDIVIDUAL-LEVEL DIVERSITY METRICS — Overall")
print("=" * 70)
print(df[METRICS].describe().round(4).to_string())

print("\n" + "=" * 70)
print("INDIVIDUAL-LEVEL DIVERSITY METRICS — By Condition")
print("=" * 70)
grp = df.groupby("condition")[METRICS].agg(["mean", "std", "median"])
print(grp.round(4).to_string())

# ── Mann-Whitney U tests (A vs B) ──────────────────────────────────────────────
print("\n" + "=" * 70)
print("CONDITION COMPARISON (Mann-Whitney U, two-sided)")
print("=" * 70)

cond_a = df[df["condition"] == "A"]
cond_b = df[df["condition"] == "B"]

results = []
for m in METRICS:
    a = cond_a[m].dropna()
    b = cond_b[m].dropna()
    stat, p = stats.mannwhitneyu(a, b, alternative="two-sided")
    # rank-biserial correlation as effect size
    n1, n2  = len(a), len(b)
    r_rb    = 1 - (2 * stat) / (n1 * n2)
    results.append({
        "Metric":  m,
        "A mean":  round(a.mean(), 4),
        "B mean":  round(b.mean(), 4),
        "W":       round(stat, 1),
        "p":       round(p, 4),
        "r (RBC)": round(r_rb, 3)
    })
    sig = "***" if p < .001 else ("**" if p < .01 else ("*" if p < .05 else ("." if p < .10 else "")))
    print(f"  {m:<25} W={stat:.0f}  p={p:.4f}{sig}  r={r_rb:.3f}")

results_df = pd.DataFrame(results)

# ── correlation with aggregate Shannon ────────────────────────────────────────
print("\n" + "=" * 70)
print("CORRELATION WITH PRE-COMPUTED AGGREGATE SHANNON")
print("=" * 70)
for m in METRICS:
    r, p = stats.pearsonr(df[m].dropna(), df.loc[df[m].notna(), "Shannon"])
    print(f"  {m:<25} r={r:.3f}  p={p:.4f}")

# ── save per-user metrics ──────────────────────────────────────────────────────
out_cols = ["userId", "condition"] + METRICS + ["n_rated", "Shannon"]
df[out_cols].to_csv(OUTPUT_DIR + "Individual_Diversity_Metrics.csv", index=False)
print(f"\n✓ Per-user metrics saved → {OUTPUT_DIR}Individual_Diversity_Metrics.csv")

# ── distribution plots ─────────────────────────────────────────────────────────
LABELS = {
    "Shannon_individual": "Shannon Entropy",
    "Simpson_individual": "Simpson Index (1−D)",
    "ILD_individual":     "ILD (mean pairwise |Δrating|)",
    "Rating_StdDev":      "Rating Std Dev",
    "Rating_Range":       "Rating Range (max−min)",
}

fig = plt.figure(figsize=(16, 10))
fig.suptitle("Individual-Level Diversity Metrics by Condition", fontsize=14, y=1.01)
gs = gridspec.GridSpec(2, 3, figure=fig, hspace=0.45, wspace=0.35)

colors = {"A": "#4C72B0", "B": "#DD8452"}

for idx, m in enumerate(METRICS):
    ax = fig.add_subplot(gs[idx // 3, idx % 3])
    for cond, color in colors.items():
        vals = df[df["condition"] == cond][m].dropna()
        ax.hist(vals, bins=15, alpha=0.6, color=color, label=f"Cond {cond}",
                edgecolor="white", linewidth=0.4)
        ax.axvline(vals.mean(), color=color, linestyle="--", linewidth=1.2)
    ax.set_title(LABELS[m], fontsize=10)
    ax.set_xlabel("Value")
    ax.set_ylabel("Count")
    ax.legend(fontsize=8)

# 6th panel: scatter Shannon_individual vs aggregate Shannon
ax6 = fig.add_subplot(gs[1, 2])
for cond, color in colors.items():
    sub = df[df["condition"] == cond]
    ax6.scatter(sub["Shannon_individual"], sub["Shannon"],
                alpha=0.5, s=18, color=color, label=f"Cond {cond}")
ax6.set_xlabel("Shannon (individual)")
ax6.set_ylabel("Shannon (aggregate, pre-computed)")
ax6.set_title("Individual vs Aggregate Shannon", fontsize=10)
ax6.legend(fontsize=8)

plt.tight_layout()
plot_path = OUTPUT_DIR + "Individual_Diversity_Distribution.pdf"
plt.savefig(plot_path, bbox_inches="tight")
plt.close()
print(f"✓ Distribution plots saved → {plot_path}")

# ── boxplots per condition ─────────────────────────────────────────────────────
fig2, axes = plt.subplots(1, len(METRICS), figsize=(16, 4))
fig2.suptitle("Individual Diversity Metrics: Condition A vs B", fontsize=13)

for ax, m in zip(axes, METRICS):
    data_a = df[df["condition"] == "A"][m].dropna()
    data_b = df[df["condition"] == "B"][m].dropna()
    bp = ax.boxplot([data_a, data_b], labels=["A", "B"],
                    patch_artist=True, widths=0.5,
                    medianprops=dict(color="black", linewidth=1.5))
    bp["boxes"][0].set_facecolor("#4C72B0")
    bp["boxes"][1].set_facecolor("#DD8452")
    for patch in bp["boxes"]:
        patch.set_alpha(0.7)
    ax.set_title(LABELS[m], fontsize=9)
    ax.set_ylabel("Value")

plt.tight_layout()
box_path = OUTPUT_DIR + "Individual_Diversity_Boxplots.pdf"
plt.savefig(box_path, bbox_inches="tight")
plt.close()
print(f"✓ Boxplots saved → {box_path}")

print("\nDone.")
