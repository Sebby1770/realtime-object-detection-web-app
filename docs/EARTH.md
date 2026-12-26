# Earth · EuroSAT

**Contains modified Copernicus Sentinel data (EuroSAT, published 2018).** The dates of individual satellite acquisitions are unavailable in the RGB release. See the [Copernicus Sentinel data licence](https://ewds.climate.copernicus.eu/licences/ec-sentinel).

[Explore the contact sheet](../static/learn/earth.jpg) · [Inspect the source files and labels](../static/learn/earth.json) · [Review the classifier benchmark](EARTH_BENCHMARK.md)

## What can you learn from one tile?

A dark line crossing a field might be a river or a road. In Model Lab, choose **Earth · EuroSAT** and train with the defaults. In **Evaluate**, select the **river** row and **highway** column. Compare those two mistakes with the closest examples from the training set. Does the background look more informative than the dark line? Try **Explain prediction** to see how obscuring a small area changes the score.

Each of these 240 tiles has one label. A scene can contain several kinds of land cover. The [EuroSAT authors](https://github.com/phelber/EuroSAT) describe [64 × 64 patches across Europe](https://arxiv.org/pdf/1709.00029). At 10 metres per pixel, a patch spans approximately 640 metres on a side. The app enlarges the RGB image to fit MobileNet’s input. The ground detail stays the same.

## Source and rights

Patrick Helber, Benjamin Bischke, Andreas Dengel and Damian Borth published [EuroSAT v2 on Zenodo](https://zenodo.org/records/7711810). This app uses a balanced subset of the [RGB archive](https://zenodo.org/records/7711810/files/EuroSAT_RGB.zip). Each tile was resized with bilinear interpolation, assembled into a JPEG contact sheet and encoded as a feature vector.

EuroSAT is distributed under the [MIT licence](https://github.com/phelber/EuroSAT/blob/master/LICENSE). Copyright © 2023 Patrick Helber. Keep the [licence notice](../static/learn/earth-license.txt) and Copernicus attribution with redistributed copies. The [dataset index](../static/learn/earth.json) includes both notices and the original archive paths.

The dataset authors request citations to these publications.

- Patrick Helber, Benjamin Bischke, Andreas Dengel and Damian Borth. [EuroSAT: A Novel Dataset and Deep Learning Benchmark for Land Use and Land Cover Classification](https://doi.org/10.1109/JSTARS.2019.2918242). IEEE Journal of Selected Topics in Applied Earth Observations and Remote Sensing, 2019.
- Patrick Helber, Benjamin Bischke, Andreas Dengel and Damian Borth. [Introducing EuroSAT: A Novel Dataset and Deep Learning Benchmark for Land Use and Land Cover Classification](https://doi.org/10.1109/IGARSS.2018.8519248). IEEE International Geoscience and Remote Sensing Symposium, 2018.

## Selection and limits

The source archive has 27,000 images in 10 classes. Within each class, the [preparation script](../scripts/prepare-earth.mjs) sorts files by the SHA-256 digest of `rtd-eurosat-v1/<archive path>`. It takes the first 24 distinct tiles in that order, before any model predictions. The sheet has 12 columns and two rows per class. File order in the index runs left to right, then top to bottom.

Each tile is its own split group. The default 20% target rounds to five held-out tiles per class, leaving 190 training tiles and 50 for evaluation. Nearby patches may show similar terrain and lighting. The RGB files lack location metadata, so geographic leakage between the two groups is possible. These scores describe a random split of a small balanced sample. For evidence about a new region, reserve a geographically separate test area before choosing settings.

## Reproduce

With Node.js 22 or newer, the first command checks the ten measured splits entirely offline. The second exports a classifier for **Load model**. Choose a new output path each time.

```sh
node scripts/train-flowers.mjs --earth --check
node scripts/train-flowers.mjs --earth --model earth-model.json
```

To rebuild the underlying data, use Node.js 22 or newer, curl, Info-ZIP unzip, FFmpeg and Google Chrome. Run from the project root. The first command downloads about 95 MB. Pass an existing `EuroSAT_RGB.zip` as its first argument to reuse a local copy. The script checks the archive before extracting the selected files into a temporary directory.

```sh
node scripts/prepare-earth.mjs
npm ci --ignore-scripts
PLAYWRIGHT_CHROME=1 node scripts/build-embeddings.mjs --earth
node scripts/train-flowers.mjs --earth --check
```

The published sheet used FFmpeg 9.0.2. Other encoders, decoders or browser versions may produce different bytes. Review differences before updating the benchmark with `node scripts/train-flowers.mjs --earth --write` and the offline cache with `node scripts/offline-manifest.mjs`.

| File | SHA-256 |
|---|---|
| `EuroSAT_RGB.zip` | `b4f5b234ecb7d7ff9c6cddb046543b4717c53fd6e9815be6c0e80cc614f51b90` |
| `earth.jpg` | `e25613271fd42b36bcafc58bafc314d5f004c720a747b53d1892bedea1be6917` |
| `earth-vectors.json` | `1149b245fb105e380db2f9ff18b0bddeb856dda83bbc2564dd8c0a403c07f464` |
