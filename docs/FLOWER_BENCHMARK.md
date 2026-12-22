# Flower classification benchmark

Both methods achieved the same mean accuracy. Across 10 splits the learned classifier averaged **73.3%** on held-out photos, with 3 wins, 3 ties and 4 losses against nearest centroid. The range across splits shows why a single score can mislead.

[Measured results](flower-benchmark.json) · [Data and photo credits](FLOWERS.md) · [Classifier](../static/learn/classifier.js)

## Method

The [flower subset](../static/learn/flowers.jpg) has 150 photos from 150 distinct Flickr accounts. Each image has one class label. Both methods use the same frozen 1024-component MobileNet V3 Small embeddings. All repeated runs use the committed vectors, so this experiment can run offline.

For each seed from 42 to 51, the browser’s split function reserves 20.0% of each class and keeps photographers together. Both methods fit on the same 120 photos and predict the same 30 held-out photos.

- **Classifier.** Fit a linear softmax layer with equal weight per class, L2 regularization and full-batch Adam. Use the final update after 50 epochs for every split. The holdout has no role in choosing a checkpoint.
- **Baseline.** Average the normalized training embeddings for each class. Predict whichever centroid has the highest cosine similarity to the query.

## Sensitivity to the split

| Method | Mean accuracy | SD (pp) | Range | Mean macro F1 | SD (F1) |
| --- | --- | --- | --- | --- | --- |
| Linear softmax | 73.3% | 8.5 | 63.3%–90.0% | 0.732 | 0.087 |
| Nearest centroid | 73.3% | 9.9 | 60.0%–93.3% | 0.729 | 0.100 |

Accuracy is the fraction of correct top predictions. Macro F1 is the arithmetic mean of the class F1 scores. SD is the sample standard deviation across splits. Accuracy SD is measured in percentage points (pp). This measures split-to-split variation. The holdouts overlap, covering 137 distinct photos, so treating them as independent trials would exaggerate the amount of evidence.

| Seed | Train accuracy | Held-out accuracy | Baseline accuracy | Held-out F1 | Baseline F1 |
| --- | --- | --- | --- | --- | --- |
| 42 | 100.0% | 70.0% | 70.0% | 0.710 | 0.696 |
| 43 | 100.0% | 70.0% | 66.7% | 0.695 | 0.656 |
| 44 | 100.0% | 73.3% | 83.3% | 0.736 | 0.825 |
| 45 | 100.0% | 90.0% | 93.3% | 0.901 | 0.933 |
| 46 | 100.0% | 70.0% | 60.0% | 0.691 | 0.598 |
| 47 | 100.0% | 86.7% | 80.0% | 0.868 | 0.801 |
| 48 | 100.0% | 63.3% | 66.7% | 0.629 | 0.666 |
| 49 | 100.0% | 66.7% | 66.7% | 0.663 | 0.664 |
| 50 | 100.0% | 70.0% | 70.0% | 0.693 | 0.688 |
| 51 | 100.0% | 73.3% | 76.7% | 0.733 | 0.761 |

## Default run · seed 42

21 of 30 held-out photos were correct. Changing just one prediction changes accuracy by 3.3 percentage points. Rows show the source label. Columns show the classifier’s prediction.

| Actual / predicted | daisy | dandelion | rose | sunflower | tulip | Precision | Recall | F1 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| daisy | 5 | 0 | 0 | 1 | 0 | 83.3% | 83.3% | 0.833 |
| dandelion | 1 | 4 | 0 | 1 | 0 | 100.0% | 66.7% | 0.800 |
| rose | 0 | 0 | 4 | 2 | 0 | 80.0% | 66.7% | 0.727 |
| sunflower | 0 | 0 | 0 | 5 | 1 | 45.5% | 83.3% | 0.588 |
| tulip | 0 | 0 | 1 | 2 | 3 | 75.0% | 50.0% | 0.600 |

### Inspect the misses

6 of the 9 errors were predictions of **sunflower**. The table links each error to its credited source. Scores are softmax outputs and have not been calibrated.

| Source photo | Label | Prediction | Top score | Baseline |
| --- | --- | --- | --- | --- |
| [16018886851](https://www.flickr.com/photos/82066314@N06/16018886851/) | rose | sunflower | 46.2% | sunflower |
| [7189043225](https://www.flickr.com/photos/ealingjeff/7189043225/) | daisy | sunflower | 43.8% | daisy |
| [15275144259](https://www.flickr.com/photos/phalaenopsisaphrodite523/15275144259/) | tulip | rose | 42.7% | rose |
| [19602790836](https://www.flickr.com/photos/infomastern/19602790836/) | dandelion | daisy | 41.1% | daisy |
| [15241052342](https://www.flickr.com/photos/edrost88/15241052342/) | sunflower | tulip | 40.1% | tulip |
| [3419166382](https://www.flickr.com/photos/jrguillaumin/3419166382/) | dandelion | sunflower | 32.2% | sunflower |
| [17408197905](https://www.flickr.com/photos/131947100@N08/17408197905/) | tulip | sunflower | 31.5% | tulip |
| [3526860692](https://www.flickr.com/photos/ohnuts/3526860692/) | rose | sunflower | 31.4% | sunflower |
| [2374855021](https://www.flickr.com/photos/75976921@N00/2374855021/) | tulip | sunflower | 26.0% | sunflower |

The [contact sheet](../static/learn/flowers.jpg) is useful for diagnosing what the classifier saw. A bee fills much of the dandelion crop in row 6, column 8. A bridge dominates the tulip crop in row 15, column 9. These examples suggest inspecting crop quality and label ambiguity before changing the optimizer. They do not establish why a particular prediction was made.

This small balanced collection does not measure performance on unconstrained camera images, unseen classes or bounding boxes. The encoder’s pretraining data may overlap with the collection. A stronger deployment study would reserve an independently collected test set before making further design choices.

## Reproduce or export

Use Node.js 22 or newer at the repository root. The first command recomputes this report in memory. The second checks both committed result files. The third saves the default split’s trained weights to a new file for import in the app.

```sh
node scripts/train-flowers.mjs
node scripts/train-flowers.mjs --check
node scripts/train-flowers.mjs --model flowers-model.json
```

To regenerate the vectors from the credited photos, install project dependencies and run `PLAYWRIGHT_CHROME=1 node scripts/build-embeddings.mjs` with Chrome available. This stage downloads the pinned encoder and runtime. Device and runtime differences may affect feature values. After reviewing any input or training changes, use `node scripts/train-flowers.mjs --write` to refresh the measured report and JSON. The exported model contains class names and the learned layer. It requires the same encoder to process new pictures.
