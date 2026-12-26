# Image Atlas

[Open Flowers](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers) · [Explore Earth](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=earth) · [Replay the comparison](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=127&c=0&yes=128%2C125%2C131&no=7%2C64&view=compare) · [See benchmark results](ATLAS_BENCHMARK.md)

Search by showing the browser an example. A query can be a tile in the map, a new photo, or a cropped detection from the object detector. Press **V** from the main workspace to start.

## Try the tulip search

1. Open **Flowers** with the default reference, a bed of pale pink tulips. Try **Colour** to search by palette. Switch back to **Features** to search using MobileNet V3.
2. Choose **−** under a daisy and then under a rose. Watch the next results change. Choose **+** under a tulip to refine them again. A positive example pulls the query towards it. A negative example pushes the query away.
3. Select **Compare**. Before you mark anything, it compares feature and colour searches. After a mark, both rows use the current slider setting. Both exclude every example already marked.
4. [Load five saved choices](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=127&c=0&yes=128%2C125%2C131&no=7%2C64). Compare the five highest results from the 144 remaining images. With the marks, five of the top five are tulips. Without them, one is a tulip. [This sunflower example](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=107&c=0&yes=113%2C91%2C101%2C98&no=147&view=compare) shows the opposite effect. The number of correct matches falls from three to one.
5. Select a result to make it your reference. This starts a fresh search at the same colour setting. **Undo** restores the previous search. To discard one mark, select its thumbnail under **Refine matches**.

[![Marked examples and new matches](screenshots/atlas-feedback.jpg)](https://sebby1770.github.io/realtime-object-detection-web-app/?atlas=flowers#i=127&c=0&yes=128%2C125%2C131&no=7%2C64)

## Read the map

- Lime marks the reference. White outlines identify the top five results. Plus and minus badges mark your choices. Hover to enlarge a thumbnail or use arrow keys with the map focused. Enter selects it. Pinch, use the wheel or press + and − to zoom. Drag to pan and press 0 to fit.
- The map interpolates between two principal component analyses, one for features and one for colour. Each uses two axes. Grid placement moves neighbours apart to keep all the photos visible. Use **Ranked** for exact ordering.
- Numbers below results are cosine similarities. A value of 1 means identical vector direction. A score of 0.7 does not mean 70% confidence. Arrows show movement since the preceding ranking. Scores depend on the collection, representation and query.
- **Features** uses all 1,024 MobileNet dimensions. **Colour** uses 125 soft RGB histogram bins with square-root normalisation. **Blend** gives both scores equal weight. Words, filenames and class labels never enter the distance calculation.
- Feedback uses a Rocchio-style update on each representation. The new direction is the original vector plus the mean of positive examples minus half the mean of negative examples. Each mean is omitted if the corresponding group is empty. This is a change to the search, with no updates to MobileNet.

## Use your images

Choose **Import** and select 2–300 files. A single file dropped on an existing collection becomes a query. Dropping multiple files opens a new local collection. Each image is centre-cropped to 224 × 224 and exact duplicate crops appear once. Use **New query** to find relatives of another photo without adding it to the album.

To search for objects, open photos in the detector and wait for analysis. Set the confidence threshold, press **V**, then select **Import → Index detected photo objects**. With no active source, try the sample scenes instead. The app uses the square centre of each box. The detector may have missed objects or assigned incorrect names. Long narrow objects can lose details. The crop importer accepts still images. For videos, use reviewed boxes in Annotation Studio, then **Import → Use my Model Lab examples**.

The runtime and model download on first use. **Install offline** caches them for disconnected use. Public examples have precomputed vectors. Personal images remain in the tab and sharing links are disabled for local collections or external references. Close the Atlas to clear its copies. Source files and examples already open in the detector or Model Lab have their own lifetimes.

## Turn feedback into a classifier

1. Choose a reference, at least one more **+** example and two **−** examples. The reference and positive group become **Match**, negatives become **Other**. Include many independent examples per group for a more meaningful test.
2. Choose **Train in Model Lab → Train on my feedback**. The original source groups are preserved. Two crops from one photo count as one source. Each class needs at least two sources. Check the split and choose **Train model**.
3. Use **Try model** on fresh photos or a live camera. Every image receives one of the two labels, including unrelated objects. Scores from the handful of examples used to refine a search can be misleading. Keep an independent test set.
4. Save the weights before closing the Atlas if you want to reuse the model. The temporary feedback dataset disappears on close. The original personal examples in Model Lab remain available.

For a fully labelled task, choose **Train on all dataset labels** in either built-in collection. [The Earth exercise](MODEL_LAB.md#explore-satellite-images) uses ten land-cover classes.

## Share or export

**Share** copies a link to a search on the built-in datasets. It includes the collection, reference position, slider value, feedback positions and comparison mode. No images or labels are embedded. Colour decoding may vary slightly between browsers.

**Export** saves either a PNG of the reference and up to 11 matches, or a CSV with all remaining candidates, both similarities, blended score and feedback. Personal files can include private names and photographic content. Inspect exports before sharing them.

See the [flower credits](FLOWERS.md), [EuroSAT licence and attribution](EARTH.md) and [reproducible retrieval benchmark](ATLAS_BENCHMARK.md).
