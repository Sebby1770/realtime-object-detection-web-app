# Model Lab

[Train the flower demo](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=demo) · [Use your photos](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=custom) · [See the benchmark](FLOWER_BENCHMARK.md)

Can a model tell a mug from a bowl, or has it just learned which shelf you keep them on? Model Lab lets you train a classifier in your browser, inspect individual mistakes and test it on a different shelf. Each prediction assigns one class to a square crop. The main detector still handles finding objects and drawing boxes.

## Investigate a mistake

1. **[Open the demo](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=demo)** to train automatically. From the detector, press **T** or choose **Model Lab**, then select **Flowers · Demo** and **Train model**. Keep 50 epochs, 20% holdout and seed 42.
2. **Open Evaluate.** The model gets 21 of 30 held-out photos right. In the confusion matrix, find the **tulip** row and **sunflower** column. Select the **2** to see those two mistakes. Each row is the original label and each column is the prediction.
3. **Inspect a photo.** Compare the scores with **Similar training photos**. These neighbours come from other source groups, ranked by cosine similarity across all 1,024 features. The **Mistakes** filter shows all held-out errors. **Least certain** orders held-out photos by their highest class score, lowest first.
4. **Choose Explain prediction.** The app runs 37 passes. It scores the original, then covers one tile at a time in a 6 × 6 grid with the image’s mean colour. Warm areas show where masking lowered the original prediction’s score. This measures sensitivity to a particular edit. The mask itself can change the image in surprising ways.
5. **Open Explore.** Colours indicate labels, circles show training photos and diamonds show held-out photos. Select a point to inspect it. Principal component analysis (PCA) fits two axes to the training features alone. The percentages show how much training variation each axis captures. Two photos can look close on the map while differing along directions the plot leaves out.

## Explore satellite images

[Train on Earth](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=earth) or select **Earth · EuroSAT** under Dataset. The 240 Sentinel-2 tiles cover ten classes. Each original RGB tile is 64 × 64 pixels. The default split reserves five examples from each class. The classifier gets 44 of 50 right and the baseline gets 43. In **Evaluate**, check the river row and highway column. Nearby tiles may share landscape features and the split does not test a new region. [Credits](EARTH.md) · [Ten-split benchmark](EARTH_BENCHMARK.md)

[Train with Image Atlas feedback](IMAGE_ATLAS.md#turn-feedback-into-a-classifier) to define your own two-class task without typing labels.

## Teach it your own classes

Open [My examples](https://sebby1770.github.io/realtime-object-detection-web-app/?learn=custom) or choose it under **Dataset**. Set a few photos aside for a final test before you start.

1. Choose **Add photos**, enter `mug` as the **Class name**, then **Choose photos**. Select several different pictures of mugs. The lab uses the centre square of each photo.
2. Repeat for `bowl`. Photograph both classes on the same backgrounds and vary the angle, distance and lighting. Include several different mugs and bowls if you want the model to recognise new ones.
3. Check the class counts and split. Choose **Train model**, then inspect **Evaluate**. Try the photos you set aside in **Try model**. Move the same mug between shelves and watch whether the prediction changes.

Use 2–16 classes, names up to 64 characters and at most 500 examples in total. Each class needs at least two independent sources so both training and evaluation contain that class. With just two photos per class, one wrong answer can change the result dramatically. Identical centre crops are skipped if the labels agree. Remove conflicting examples before adding them under another label. Near-duplicates such as burst photos can still inflate scores.

### Collect a class with your camera

Choose **Add photos**, enter a class name and select **Take photos**. Centre the object, choose **Capture** for each angle and click an unwanted thumbnail to remove it. Add up to 12 photos per session. The app keeps each session entirely in training or entirely in evaluation. Collect a second session for each class with a new object or background. Repeating the same setup can overstate performance. Closing the capture dialog discards any shots you have yet to add.

### Use boxes from Annotation Studio

Load a batch of photos in the detector, wait for analysis and press **A**. In **Edit labels**, correct the boxes and class names, add missing objects and choose **Mark reviewed** for each image. Choose **Train on boxes** to bring the reviewed objects into Model Lab. Only reviewed boxes contribute examples. Each crop uses the largest centred square inside its box, so check whether long or narrow objects lose important details.

For video, use **Label frames** in the search results. All crops from one recording stay together in the split, just as all boxes from one photo stay together. A hundred frames from one video still count as one source. If the split fails, add separate recordings or photos for each class. The actual holdout fraction can differ from the requested one to keep sources together.

## Test, save and reload

- **Try model** accepts a dropped image, **Test photo** or **Start camera**. For the camera, use HTTPS or localhost, stop the detector camera first and grant video access. Centre one subject in the preview. **Stop camera** freezes the latest crop. The time in milliseconds measures crop preparation and feature extraction.
- **Watch for unfamiliar inputs.** Even an empty shelf gets a class. Softmax scores rank the known labels and can be high for unrelated pictures. They are uncalibrated, so a score of 90% carries no guarantee of 90% accuracy.
- **Export model → Download weights · JSON** saves the learned weights, biases, class names and encoder identifier. Use **Load model** to run predictions later with the same MobileNet encoder. **Experiment report · JSON** saves settings, scores and learning curves. Neither file contains photos. Keep the original images and labels separately if you plan to retrain.
- **Privacy and offline use.** Model Lab processes images on this device. Custom examples live in tab memory until you clear them, reload or enable privacy mode. The first time you use your own photos, camera input or explanations, the app may download MediaPipe and the 4.1 MB MobileNet model. Choose **Install offline** while connected to cache these assets. If image tools are unavailable, check privacy mode and active Studio effects before using original pixels.

## Read the results

The [encoder](../static/learn/encoder.js) turns each 224 × 224 crop into a unit-length vector with a frozen MobileNet V3 Small. Training fits a linear softmax layer on these vectors. The [classifier](../static/learn/classifier.js) gives each class equal weight and uses full-batch Adam with a 0.02 learning rate and a 0.001 L2 penalty on weights. Each epoch makes one update. The seed determines the grouped split. The final epoch supplies the weights.

| View | What to look for |
| --- | --- |
| **Learning curve** | Drag across the chart to inspect each epoch. Switch between accuracy and cross-entropy loss. Rising held-out loss as training loss falls can signal overfitting. |
| **Held-out accuracy** | The fraction of correct predictions on photos excluded from training. In the demo each photo moves the score by 3.3 percentage points. |
| **Macro F1** | The mean of the class F1 scores, giving each class equal weight. F1 combines precision and recall. Hover over a class F1 in the matrix for both numbers. |
| **Baseline** | The nearest-centroid model predicts the class whose average training vector has the highest cosine similarity to an input. Compare its accuracy on the same held-out photos. |

The default flower run reaches **100% training accuracy** and **70% held-out accuracy**, tying the baseline on accuracy. Across seeds 42–51, both methods average **73.3%** held-out accuracy. The learned model ranges from 63.3% to 90.0%. These splits overlap. Use the [full benchmark](FLOWER_BENCHMARK.md) to see how sensitive the result is to the split. After experimenting with the settings, evaluate on fresh data before making performance claims.

## Reproduce the experiment

The demo uses 30 photos each of daisies, dandelions, roses, sunflowers and tulips. A deterministic selection from TensorFlow Flowers gives 150 distinct Flickr accounts. The [photo credits and sampling method](FLOWERS.md) cover each CC BY 2.0 original and its transformation. The browser and command line share [precomputed vectors](../static/learn/vectors.json) and training code.

Run from the repository root with Node.js 22 or newer. These commands work offline with the checked-in data. They print the benchmark, check it against the committed Markdown and [JSON results](flower-benchmark.json), then export seed 42’s model. Choose a fresh filename for each export. Import the resulting file with **Load model**.

```sh
node scripts/train-flowers.mjs
node scripts/train-flowers.mjs --check
node scripts/train-flowers.mjs --model flowers-model.json
```

To rebuild from the original archive, use a network connection, curl, tar, FFmpeg and Chrome. The following commands replace the generated files. Review changes to the images, features and results before publishing. FFmpeg, browser and hardware differences can affect the exact bytes.

```sh
npm ci
node scripts/prepare_flowers.mjs
PLAYWRIGHT_CHROME=1 node scripts/build-embeddings.mjs
node scripts/train-flowers.mjs --write
node scripts/offline-manifest.mjs
node scripts/train-flowers.mjs --check
node --test tests/flower-benchmark.test.js
```

The [preparation script](../scripts/prepare_flowers.mjs) verifies the source archive and builds a JPEG contact sheet and index. Pass an existing archive path as its first argument to reuse a download. The [embedding script](../scripts/build-embeddings.mjs) checks the contact sheet and runs the browser encoder on every tile. It records the model and image hashes, runtime version and ordered photo IDs alongside the vectors.
