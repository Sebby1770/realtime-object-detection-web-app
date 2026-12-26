# Image Atlas retrieval benchmark

How often does an image search return the same class of object or landscape? Every image takes a turn as the query. We search the rest of its own collection and count a match when the stored class agrees.

[Raw metrics and individual feedback counts](atlas-benchmark.json) · [Search algorithm](../static/atlas/retrieval.js) · [Flower credits](FLOWERS.md) · [Earth credits](EARTH.md)

## Flowers

150 queries across 5 classes. Each query searches 149 candidates. A random ordering has expected precision@5 of 19.5%.

| Ranking | Precision@5 | Hit rate@5 | mAP |
| --- | --- | --- | --- |
| Colour only | 38.0% | 83.3% | 0.306 |
| Equal blend | 60.3% | 91.3% | 0.430 |
| MobileNet | 64.5% | 92.7% | 0.477 |

### One round of feedback

After removing the five marked results, 144 candidates remain per query. Both rankings use the same remaining images. Expected random precision@5 is now 17.9%.

| Ranking | Precision@5 | Hit rate@5 | mAP |
| --- | --- | --- | --- |
| Original vector | 52.8% | 92.7% | 0.409 |
| Feedback vector | 72.0% | 98.0% | 0.514 |

The number of relevant images in the next five rose for **88** queries, stayed the same for **50** and fell for **12**.

### Replay two searches

These examples show the largest gain and loss among queries that received both kinds of feedback. The first link shows the five results the simulated reviewer marked. The second opens the adjusted search. Compare its matches with positions 6–10 of the original search.

| Query | Matches in first five | Next five without feedback | Next five with feedback |
| --- | --- | --- | --- |
| [dandelion](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=37&c=0) | 2 | 1 | [5](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=37&c=0&yes=34%2C54&no=12%2C8%2C90) |
| [sunflower](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=107&c=0) | 4 | 3 | [1](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=107&c=0&yes=113%2C91%2C101%2C98&no=147) |

### Precision@5 by query class

| Class | Queries | Colour | MobileNet | Remaining | With feedback |
| --- | --- | --- | --- | --- | --- |
| daisy | 30 | 47.3% | 67.3% | 55.3% | 79.3% |
| dandelion | 30 | 28.0% | 72.0% | 68.7% | 83.3% |
| rose | 30 | 33.3% | 59.3% | 38.0% | 61.3% |
| sunflower | 30 | 41.3% | 65.3% | 50.7% | 67.3% |
| tulip | 30 | 40.0% | 58.7% | 51.3% | 68.7% |

## Earth

240 queries across 10 classes. Each query searches 239 candidates. A random ordering has expected precision@5 of 9.6%.

| Ranking | Precision@5 | Hit rate@5 | mAP |
| --- | --- | --- | --- |
| Colour only | 48.2% | 82.5% | 0.321 |
| Equal blend | 66.6% | 93.3% | 0.476 |
| MobileNet | 66.2% | 93.3% | 0.508 |

### One round of feedback

After removing the five marked results, 234 candidates remain per query. Both rankings use the same remaining images. Expected random precision@5 is now 8.4%.

| Ranking | Precision@5 | Hit rate@5 | mAP |
| --- | --- | --- | --- |
| Original vector | 54.5% | 87.1% | 0.435 |
| Feedback vector | 71.2% | 96.3% | 0.537 |

The number of relevant images in the next five rose for **127** queries, stayed the same for **95** and fell for **18**.

### Replay two searches

These examples show the largest gain and loss among queries that received both kinds of feedback. The first link shows the five results the simulated reviewer marked. The second opens the adjusted search. Compare its matches with positions 6–10 of the original search.

| Query | Matches in first five | Next five without feedback | Next five with feedback |
| --- | --- | --- | --- |
| [annual crop](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth#i=22&c=0) | 2 | 0 | [5](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth#i=22&c=0&yes=13%2C6&no=231%2C31%2C228) |
| [highway](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth#i=78&c=0) | 3 | 4 | [2](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth#i=78&c=0&yes=75%2C89%2C95&no=199%2C189) |

### Precision@5 by query class

| Class | Queries | Colour | MobileNet | Remaining | With feedback |
| --- | --- | --- | --- | --- | --- |
| annual crop | 24 | 25.8% | 67.5% | 52.5% | 72.5% |
| forest | 24 | 80.8% | 92.5% | 83.3% | 92.5% |
| herbaceous vegetation | 24 | 35.0% | 62.5% | 50.8% | 75.0% |
| highway | 24 | 35.0% | 50.0% | 34.2% | 45.8% |
| industrial | 24 | 79.2% | 85.8% | 78.3% | 96.7% |
| pasture | 24 | 65.8% | 73.3% | 61.7% | 79.2% |
| permanent crop | 24 | 25.8% | 57.5% | 37.5% | 54.2% |
| residential | 24 | 45.8% | 67.5% | 47.5% | 69.2% |
| river | 24 | 30.0% | 26.7% | 20.0% | 36.7% |
| sea or lake | 24 | 58.3% | 79.2% | 79.2% | 90.8% |

## Method

1. Exclude the query image by ID. Compare cosine similarity of frozen MobileNet V3 Small embeddings, colour histogram affinity and the equal-weight average of the two scores. The colour vector uses the square roots of 125 soft RGB bin frequencies. Labels play no role in the initial ranking. Exact ties use the image ID.
2. Simulate a reviewer who sees the first five MobileNet matches and marks every same-class image as relevant and the rest as irrelevant. Build a new query by adding the mean relevant vector to the original vector and subtracting half the mean irrelevant vector. Omit a term if that group is empty. Normalise the result.
3. Exclude all five reviewed images from both rankings. Compare the original and adjusted MobileNet vectors on the remaining candidates. Use the remaining baseline for this comparison because the original top five have been removed.

**Precision@5** averages the proportion of relevant images among the first five. **Hit rate@5** measures how many queries return at least one relevant image in those five. **Mean average precision (mAP)** averages the precision at every relevant rank for each query, then averages across queries. Expected random precision is the mean fraction of relevant candidates in each search pool.

## Limits

Class labels are a rough proxy for visual intent. A user looking for a colour or texture may prefer matches from a different class. The simulated reviewer has perfect label knowledge for the five revealed results. People can disagree. Queries reuse images across searches, so the results are descriptive and dependent. Nearby satellite tiles may share terrain. Pretraining overlap is unknown. These scores describe retrieval within these two collections and do not measure accuracy on new data.

## Reproduce

Use Node.js 22 or newer and the installed Chrome browser. Run from the project root. After installing dependencies, the benchmark uses only local assets.

```sh
npm ci --ignore-scripts
PLAYWRIGHT_CHROME=1 node scripts/benchmark-atlas.mjs --check
```

Omit `--check` to print a fresh report. Differences in JPEG decoding across browsers can move close colour matches. After reviewing any changes, use `--write` to refresh both reports.
