# Earth classification benchmark

The classifier’s mean accuracy exceeded the baseline by 2.0 percentage points. Across 10 splits the learned classifier averaged **85.2%** on held-out photos, with 5 wins, 3 ties and 2 losses against nearest centroid. The range across splits shows why a single score can mislead.

[Measured results](earth-benchmark.json) · [Data and photo credits](EARTH.md) · [Classifier](../static/learn/classifier.js)

## Method

The [EuroSAT subset](../static/learn/earth.jpg) has 240 Sentinel-2 RGB tiles across 10 classes. Contains modified Copernicus Sentinel data (EuroSAT, published 2018). Each image has one class label. Both methods use the same frozen 1024-component MobileNet V3 Small embeddings. All repeated runs use the committed vectors, so this experiment can run offline.

For each seed from 42 to 51, the browser’s split function targets 20.0% of each class. Rounding to whole tiles puts 5 of 24 examples per class in the holdout. Both methods fit on the same 190 photos and predict the same 50 held-out photos.

- **Classifier.** Fit a linear softmax layer with equal weight per class, L2 regularization and full-batch Adam. Use the final update after 50 epochs for every split. The holdout has no role in choosing a checkpoint.
- **Baseline.** Average the normalized training embeddings for each class. Predict whichever centroid has the highest cosine similarity to the query.

## Sensitivity to the split

| Method | Mean accuracy | SD (pp) | Range | Mean macro F1 | SD (F1) |
| --- | --- | --- | --- | --- | --- |
| Linear softmax | 85.2% | 6.5 | 70.0%–94.0% | 0.849 | 0.066 |
| Nearest centroid | 83.2% | 7.5 | 70.0%–96.0% | 0.828 | 0.077 |

Accuracy is the fraction of correct top predictions. Macro F1 is the arithmetic mean of the class F1 scores. SD is the sample standard deviation across splits. Accuracy SD is measured in percentage points (pp). This measures split-to-split variation. The holdouts overlap, covering 215 distinct photos, so treating them as independent trials would exaggerate the amount of evidence.

| Seed | Train accuracy | Held-out accuracy | Baseline accuracy | Held-out F1 | Baseline F1 |
| --- | --- | --- | --- | --- | --- |
| 42 | 98.4% | 88.0% | 86.0% | 0.880 | 0.854 |
| 43 | 99.5% | 70.0% | 70.0% | 0.698 | 0.698 |
| 44 | 98.9% | 80.0% | 76.0% | 0.791 | 0.755 |
| 45 | 98.4% | 94.0% | 96.0% | 0.940 | 0.960 |
| 46 | 98.9% | 86.0% | 86.0% | 0.857 | 0.861 |
| 47 | 98.4% | 88.0% | 90.0% | 0.880 | 0.901 |
| 48 | 98.9% | 90.0% | 84.0% | 0.898 | 0.830 |
| 49 | 98.4% | 84.0% | 84.0% | 0.838 | 0.836 |
| 50 | 99.5% | 86.0% | 76.0% | 0.854 | 0.751 |
| 51 | 98.9% | 86.0% | 84.0% | 0.853 | 0.832 |

## Default run · seed 42

44 of 50 held-out photos were correct. Changing just one prediction changes accuracy by 2.0 percentage points. Rows show the source label. Columns show the classifier’s prediction.

| Actual / predicted | annual crop | forest | herbaceous vegetation | highway | industrial | pasture | permanent crop | residential | river | sea or lake | Precision | Recall | F1 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| annual crop | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 80.0% | 80.0% | 0.800 |
| forest | 0 | 4 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 100.0% | 80.0% | 0.889 |
| herbaceous vegetation | 0 | 0 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 71.4% | 100.0% | 0.833 |
| highway | 0 | 0 | 0 | 5 | 0 | 0 | 0 | 0 | 0 | 0 | 71.4% | 100.0% | 0.833 |
| industrial | 0 | 0 | 0 | 0 | 5 | 0 | 0 | 0 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| pasture | 0 | 0 | 1 | 0 | 0 | 4 | 0 | 0 | 0 | 0 | 100.0% | 80.0% | 0.889 |
| permanent crop | 1 | 0 | 0 | 0 | 0 | 0 | 4 | 0 | 0 | 0 | 100.0% | 80.0% | 0.889 |
| residential | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 5 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| river | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 3 | 0 | 75.0% | 60.0% | 0.667 |
| sea or lake | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 5 | 100.0% | 100.0% | 1.000 |

### Inspect the misses

2 of the 6 errors were predictions of **herbaceous vegetation**. Find each missed tile on the [contact sheet](../static/learn/earth.jpg) using the row and column numbers below, starting at 1. Scores are softmax outputs and have not been calibrated.

| Tile (row, column) | Label | Prediction | Top score | Baseline |
| --- | --- | --- | --- | --- |
| earth-River-2331 (17, 8) | river | highway | 52.5% | highway |
| earth-AnnualCrop-2619 (2, 8) | annual crop | river | 51.7% | river |
| earth-Forest-2475 (4, 5) | forest | herbaceous vegetation | 42.7% | forest |
| earth-Pasture-657 (11, 12) | pasture | herbaceous vegetation | 29.0% | herbaceous vegetation |
| earth-PermanentCrop-1112 (13, 7) | permanent crop | annual crop | 28.4% | residential |
| earth-River-953 (17, 7) | river | highway | 27.9% | highway |

Each source tile appears on only one side of a split. Nearby tiles may show almost identical land cover, so geographic leakage is possible. The RGB files give no tile coordinates for grouping observations by region. To measure generalisation to new locations, construct geographically disjoint splits from georeferenced data and reserve a final test region before tuning.

This study uses small RGB patches enlarged from 64 × 64 pixels. It does not measure change over time or performance on the full multispectral EuroSAT dataset.

## Reproduce or export

Use Node.js 22 or newer at the repository root. The first command recomputes this report in memory. The second checks both committed result files. The third saves the default split’s trained weights to a new file for import in the app.

```sh
node scripts/train-flowers.mjs --earth
node scripts/train-flowers.mjs --earth --check
node scripts/train-flowers.mjs --earth --model earth-model.json
```

To regenerate the vectors from the credited photos, install project dependencies and run `PLAYWRIGHT_CHROME=1 node scripts/build-embeddings.mjs --earth` with Chrome available. This stage downloads the pinned encoder and runtime. Device and runtime differences may affect feature values. After reviewing any input or training changes, use `node scripts/train-flowers.mjs --earth --write` to refresh the measured report and JSON. The exported model contains class names and the learned layer. It requires the same encoder to process new pictures.
