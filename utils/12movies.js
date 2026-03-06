import { API_KEY, BASE_URL, MODEL } from '../config.js';

/**
 * @typedef {Object} Movie
 * @property {string} tconst - Unique movie ID
 * @property {string} titleType - Title type
 * @property {string} primaryTitle - Primary title
 * @property {string} originalTitle - Original title
 * @property {string} isAdult - Whether it's an adult movie ('0' or '1')
 * @property {string} startYear - Release year
 * @property {string} endYear - End year
 * @property {string} runtimeMinutes - Runtime duration
 * @property {string} genres - Genres, comma-separated string
 * @property {string} [summary] - Movie summary (optional). Note: Current dataset does not include this field, LLM validation is based on title and genres.
 */

/**
 * @typedef {Object} UserProfile
 * @property {string[]} in_profile_genres - User's preferred genre list (should contain at least 2)
 */

/**
 * Data quality check function
 * @param {Movie[]} movies - Movie dataset
 * @returns {Object} Data quality report
 */
export function checkDataQuality(movies) {
  const report = {
    totalMovies: movies.length,
    validMovies: 0,
    issues: {
      missingTconst: 0,
      missingTitle: 0,
      invalidYear: 0,
      missingGenres: 0,
      invalidGenres: 0
    },
    genreDistribution: {},
    yearRange: { min: Infinity, max: -Infinity }
  };

  const ALL_GENRES = [
    'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 
    'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Musical', 
    'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western'
  ];

  movies.forEach(movie => {
    let isValid = true;

    // Check required fields
    if (!movie.tconst) {
      report.issues.missingTconst++;
      isValid = false;
    }
    if (!movie.primaryTitle) {
      report.issues.missingTitle++;
      isValid = false;
    }

    // Check year
    const year = parseInt(movie.startYear, 10);
    if (isNaN(year) || year < 1900 || year > new Date().getFullYear()) {
      report.issues.invalidYear++;
      isValid = false;
    } else {
      report.yearRange.min = Math.min(report.yearRange.min, year);
      report.yearRange.max = Math.max(report.yearRange.max, year);
    }

    // Check genres
    if (!movie.genres || movie.genres === '\\N' || movie.genres === '') {
      report.issues.missingGenres++;
      isValid = false;
    } else {
      const genres = movie.genres.split(',').map(g => g.trim());
      const validGenres = genres.filter(g => ALL_GENRES.includes(g));
      
      if (validGenres.length === 0) {
        report.issues.invalidGenres++;
        isValid = false;
      } else {
        // Count genre distribution
        validGenres.forEach(genre => {
          report.genreDistribution[genre] = (report.genreDistribution[genre] || 0) + 1;
        });
      }
    }

    if (isValid) {
      report.validMovies++;
    }
  });

  return report;
}

/**
 * Fisher-Yates (aka Knuth) Shuffle algorithm.
 * Used to randomly shuffle an array.
 * @param {Array} array The array to shuffle.
 * @returns {Array} The shuffled array.
 */
export function shuffleArray(array) {
  let currentIndex = array.length, randomIndex;
  while (currentIndex !== 0) {
    randomIndex = Math.floor(Math.random() * currentIndex);
    currentIndex--;
    [array[currentIndex], array[randomIndex]] = [
      array[randomIndex], array[currentIndex]
    ];
  }
  return array;
}

/**
 * [Real API Call] Call LLM API for scenario relevance validation.
 * Added retry mechanism and better error handling
 * @param {Movie[]} movies - List of movies to validate.
 * @param {string} userQuery - User's scenario description.
 * @returns {Promise<Set<string>>} A Set containing tconst IDs of movies that passed validation.
 */
async function callLLMToVerifyScenario(movies, userQuery) {
  // If no movies need validation, return empty set directly
  if (!movies || movies.length === 0) {
    return new Set();
  }
  
  console.log(`[LLM Guard] Starting validation of ${movies.length} movies for scenario "${userQuery}"...`);
  
  const apiKey = API_KEY;
  const apiUrl = `${BASE_URL}/chat/completions`;
  const MAX_RETRIES = 3;
  const RETRY_DELAY = 1000; // 1 second

  const moviesForLLM = movies.map(m => ({
      tconst: m.tconst,
      title: m.primaryTitle,
      originalTitle: m.originalTitle,
      year: m.startYear,
      runtime: m.runtimeMinutes,
      genres: m.genres,
  }));

  const prompt = `
    You are a movie recommendation consultant.
    The user's scenario is: "${userQuery}".
    Below is a JSON string containing information about multiple movies, including title, year, runtime, and genres.
    Input data:
    ${JSON.stringify(moviesForLLM.slice(0, 100))} 
    
    Based on the movie's title, genres, year, and runtime, determine which movies are suitable for the user's scenario:
    - For "watching with kids" scenarios, avoid horror, violent, or adult content movies
    - For "romantic date" scenarios, recommend romance and comedy movies
    - For "late night viewing" scenarios, suspense and thriller movies can be included
    - Please judge based on your knowledge of movies and common sense

    Please **only** return a JSON object containing a key named "approved_tconsts" with a value that is an array containing the tconst IDs of movies you think are suitable for the user's scenario. Do not include any other explanations or text.
    Example: {"approved_tconsts": ["tt0110912", "tt0133093"]}
  `;

  // Retry mechanism
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      const payload = {
        model: MODEL,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.1,
        response_format: { type: "json_object" }
      };

      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        throw new Error(`API request failed with status ${response.status}: ${response.statusText}`);
      }

      const result = await response.json();
      
      if (!result.choices || !result.choices[0] || !result.choices[0].message) {
        throw new Error("Invalid API response structure");
      }
      
      const responseText = result.choices[0].message.content;
      const parsedResponse = JSON.parse(responseText);

      if (Array.isArray(parsedResponse.approved_tconsts)) {
        console.log(`[LLM Guard] API validation completed, ${parsedResponse.approved_tconsts.length} movies match the scenario.`);
        return new Set(parsedResponse.approved_tconsts);
      } else {
        console.warn("[LLM Guard] LLM returned incorrect format, this validation result is treated as 0 passed.");
        return new Set();
      }
    } catch (error) {
      console.error(`[LLM Guard] Attempt ${attempt} failed:`, error.message);
      
      if (attempt === MAX_RETRIES) {
        console.error("[LLM Guard] All retries failed, returning empty set");
        return new Set();
      }
      
      // Wait before retry
      console.log(`[LLM Guard] Retrying attempt ${attempt + 1} after ${RETRY_DELAY}ms...`);
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY));
    }
  }
}


/**
 * [Core Logic - New Version] Build a structurally balanced list of 12 movies for the experiment.
 * Uses an efficient "filter first, validate later" approach with dynamic genre selection and iterative review mechanism.
 * @param {Movie[]} fullMovieDataset - Full movie dataset
 * @param {UserProfile} userProfile - User profile
 * @param {string} userQuery - User scenario description
 * @returns {Promise<Movie[]>} Final list of 12 movies
 */
export async function selectMoviesForExperiment(fullMovieDataset, userProfile, userQuery) {
  console.log(`--- Starting to build experimental movie list for scenario "${userQuery}" (new logic) ---`);

  // --- Configuration and constant definitions ---
  const ALL_GENRES = [
      'Action', 'Adventure', 'Animation', 'Biography', 'Comedy', 'Crime', 'Documentary', 
      'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Musical', 
      'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western'// Total 22 genres (based on high-quality movie dataset analysis)
  ];
  
  // Data validation function
  const validateGenres = (genreString) => {
    if (!genreString || genreString === '\\N' || genreString === '' || genreString === 'undefined') {
      return false;
    }
    const genres = genreString.split(',').map(g => g.trim());
    return genres.some(genre => ALL_GENRES.includes(genre));
  };
  const MAX_ITERATIONS = 15;
  const MIN_YEAR = 1970;
  const REJECTION_THRESHOLD = 3; // Circuit breaker threshold: trigger after 3 consecutive failures
  const MAX_REPLACEMENT_ATTEMPTS = 15; // Maximum replacement attempts per genre pool

  if (!userProfile.in_profile_genres || userProfile.in_profile_genres.length < 2) {
      throw new Error("User profile (UserProfile) must contain at least two preferred genres.");
  }

  // --- Phase 1: Dynamically determine "four quadrant" movie genres ---
  const shuffledInProfile = shuffleArray([...userProfile.in_profile_genres]);
  const selectedInProfileGenres = shuffledInProfile.slice(0, 2);

  const outOfProfilePool = ALL_GENRES.filter(g => !userProfile.in_profile_genres.includes(g));
  const shuffledOutOfProfile = shuffleArray(outOfProfilePool);
  const selectedOutOfProfileGenres = shuffledOutOfProfile.slice(0, 2);
  
  let targetGenres = [...selectedInProfileGenres, ...selectedOutOfProfileGenres];
  console.log(`[Phase 1] Dynamic genre selection completed. In-profile: ${selectedInProfileGenres.join(', ')} | Out-of-profile: ${selectedOutOfProfileGenres.join(', ')}`);  
  
  // Smart circuit breaker mechanism related variables
  const rejectionTracker = new Map(); // Track failure count for each genre
  const replacedGenres = new Set(); // Record replaced genres to avoid duplicate replacements
  const replacementAttempts = { inProfile: 0, outOfProfile: 0 }; // Track replacement attempt counts
  let availableInProfilePool = userProfile.in_profile_genres.filter(g => !selectedInProfileGenres.includes(g));
  let availableOutOfProfilePool = ALL_GENRES.filter(g => !userProfile.in_profile_genres.includes(g) && !selectedOutOfProfileGenres.includes(g));
  let bestEffortMode = false; // Best effort mode flag
  console.log(`\n=== Initial Genre Pool Status ===`);
  console.log(`User preferred genres (${userProfile.in_profile_genres.length}): [${userProfile.in_profile_genres.join(', ')}]`);
  console.log(`Selected in-profile genres (2): [${selectedInProfileGenres.join(', ')}]`);
  console.log(`In-profile backup pool (${availableInProfilePool.length}): [${availableInProfilePool.join(', ')}]`);
  console.log(`Selected out-of-profile genres (2): [${selectedOutOfProfileGenres.join(', ')}]`);
  console.log(`Out-of-profile backup pool (${availableOutOfProfilePool.length}): [${availableOutOfProfilePool.slice(0, 10).join(', ')}${availableOutOfProfilePool.length > 10 ? '...' : ''}]`);

  // --- Phase 2: Data preparation and candidate pool construction ---
  console.log(`\n=== Dataset Debug Information ===`);
  console.log(`Original dataset size: ${fullMovieDataset.length}`);
  
  // ... (unchanged code)

  // Build candidate pool for new genre
  const newGenreMovies = candidatePool
      .filter(m => {
          // Correct genre matching: exact match after splitting by comma
          const movieGenres = m.genres.split(',').map(g => g.trim());
          return movieGenres.includes(replacementGenre);
      })
      .sort((a, b) => parseInt(b.startYear, 10) - parseInt(a.startYear, 10));
  genreToMoviesMap.set(replacementGenre, newGenreMovies);
  
  // Determine if cross-boundary substitution occurred
  const originalIsInProfile = isInProfile;
  const newIsInProfile = userProfile.in_profile_genres.includes(replacementGenre);
  const isCrossBoundary = originalIsInProfile !== newIsInProfile;
  
  if (isCrossBoundary) {
      console.log(`Cross-boundary substitution completed: ${genreToReplace} (${originalIsInProfile ? 'INCLUDE' : 'EXCLUDE'}) → ${replacementGenre} (${newIsInProfile ? 'INCLUDE' : 'EXCLUDE'})`);
                  const newIsInProfile = userProfile.in_profile_genres.includes(replacementGenre);
                  const isCrossBoundary = originalIsInProfile !== newIsInProfile;
                  
                  if (isCrossBoundary) {
                      console.log(`🔄 Cross-boundary substitution completed: ${genreToReplace} (${originalIsInProfile ? 'INCLUDE' : 'EXCLUDE'}) → ${replacementGenre} (${newIsInProfile ? 'INCLUDE' : 'EXCLUDE'})`);
                  } else {
                      console.log(`✅ Complete replacement: ${genreToReplace} → ${replacementGenre} (${isInProfile ? 'INCLUDE' : 'EXCLUDE'} type)`);
                  }
                  console.log(`   New genre available movies: ${newGenreMovies.length}`);
                  console.log(`   Current final list: ${finalMovies.length}/12 movies`);
                  
                  // Reset failure count for new genre
                  rejectionTracker.delete(replacementGenre);
              }
          }
          
          if (!bestEffortMode) {
              console.log(`Updated target genres: ${targetGenres.join(', ')}`);
              console.log(`\n=== Current Genre Pool Status ===`);
              console.log(`In-profile backup pool (${availableInProfilePool.length}): [${availableInProfilePool.join(', ')}]`);
              console.log(`Out-of-profile backup pool (${availableOutOfProfilePool.length}): [${availableOutOfProfilePool.slice(0, 10).join(', ')}${availableOutOfProfilePool.length > 10 ? '...' : ''}]`);
              console.log(`Replacement attempts: in-profile ${replacementAttempts.inProfile}/${MAX_REPLACEMENT_ATTEMPTS}, out-of-profile ${replacementAttempts.outOfProfile}/${MAX_REPLACEMENT_ATTEMPTS}`);
          }
      }
      
      // Check if entering best effort mode
      if (bestEffortMode) {
          console.log(`\n🚨 Entering best effort mode - abandoning strict structure requirements`);
          console.log(`Currently found ${finalMovies.length} qualified movies, will return directly`);
          console.log(`⚠️ Warning: This recommendation failed to meet 2+2 genre structure requirements`);
          break;
      }

      if (finalMovies.length >= 12) break;

      // Prepare replacement movies for next round
      console.log(`\n=== Preparing Replacement Movies for Next Round ===`);
      moviesToVerify = [];
      const currentCounts = {};
      targetGenres.forEach(g => currentCounts[g] = 0);
      finalMovies.forEach(m => {
          // Use attached targetGenre for precise counting
          if (m.targetGenre && currentCounts[m.targetGenre] < 3) {
            currentCounts[m.targetGenre]++;
          }
      });
      
      console.log(`Current movie count by genre:`, currentCounts);
      
      for (const genre of targetGenres) {
          const neededCount = 3 - (currentCounts[genre] || 0);
          console.log(`${genre}: have ${currentCounts[genre] || 0}, need ${neededCount} more`);
          
          if (neededCount > 0) {
              const availableCount = genreToMoviesMap.get(genre)?.length || 0;
              const triedCount = Array.from(triedTconsts).filter(tconst => {
                  const candidates = genreToMoviesMap.get(genre) || [];
                  return candidates.some(m => m.tconst === tconst);
              }).length;
              
              console.log(`  Available candidates: ${availableCount}, tried: ${triedCount}, remaining: ${availableCount - triedCount}`);
              
              for (let i = 0; i < neededCount; i++) {
                  const replacement = pickNextMovieForGenre(genre);
                  if (replacement) {
                      moviesToVerify.push(replacement);
                      console.log(`  ✓ Added replacement movie: ${replacement.primaryTitle}`);
                  } else {
                      console.log(`  ✗ No more ${genre} genre movies available`);
                  }
              }
          }
      }
      
      console.log(`Movies to validate next round: ${moviesToVerify.length}`);
  }

  // --- Phase 4: Finalization and return ---
  if (bestEffortMode) {
      console.log(`\n=== Best Effort Mode Results ===`);
      console.log(`⚠️ Due to scenario constraints, failed to meet strict 2+2 structure requirements`);
      console.log(`Returning currently found ${finalMovies.length} qualified movies`);
      
      // Log replacement attempt statistics
      console.log(`Replacement attempt statistics: in-profile ${replacementAttempts.inProfile} times, out-of-profile ${replacementAttempts.outOfProfile} times`);
  } else if (iteration >= MAX_ITERATIONS && finalMovies.length < 12) {
      console.warn(`Warning: Reached maximum iterations (${MAX_ITERATIONS}), but still haven't collected 12 movies.`);
  } else {
      console.log(`\n✅ Successfully completed strict structured recommendation`);
  }
  
  // Detailed print of final 12 movies, categorized by include/exclude
  console.log(`\n=== Final Filtering Results (${finalMovies.length} movies) ===`);
  
  // Display grouped by include/exclude type
  const includeMovies = finalMovies.filter(movie => selectedInProfileGenres.includes(movie.targetGenre));
  const excludeMovies = finalMovies.filter(movie => selectedOutOfProfileGenres.includes(movie.targetGenre));
  
  console.log(`\n[INCLUDE Genre Movies] User preferred genres (${selectedInProfileGenres.join(', ')})`);
  console.log(`Total ${includeMovies.length} movies:`);
  includeMovies.forEach((movie, index) => {
      console.log(`  ${index + 1}. [${movie.targetGenre}] ${movie.primaryTitle} (${movie.startYear}) [${movie.tconst}]`);
  });
  
  console.log(`\n[EXCLUDE Genre Movies] Out-of-profile genres (${selectedOutOfProfileGenres.join(', ')})`);
  console.log(`Total ${excludeMovies.length} movies:`);
  excludeMovies.forEach((movie, index) => {
      console.log(`  ${index + 1}. [${movie.targetGenre}] ${movie.primaryTitle} (${movie.startYear}) [${movie.tconst}]`);
  });
  
  // Statistics by genre
  console.log(`\n=== Genre Distribution Statistics ===`);
  const genreStats = {};
  finalMovies.forEach(movie => {
      const genre = movie.targetGenre;
      if (!genreStats[genre]) genreStats[genre] = 0;
      genreStats[genre]++;
  });
  
  Object.entries(genreStats).forEach(([genre, count]) => {
      const typeLabel = selectedInProfileGenres.includes(genre) ? 'INCLUDE' : 'EXCLUDE';
      console.log(`  ${genre}: ${count} movies (${typeLabel})`);
  });
  
  console.log(`--- Process ended, final generated ${finalMovies.length} movies. About to randomly shuffle order. ---`);
  
  return shuffleArray(finalMovies.slice(0, 12));
}

export default selectMoviesForExperiment;