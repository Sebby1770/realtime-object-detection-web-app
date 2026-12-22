# Flower photographs and preparation

This teaching subset contains 150 photos from the TensorFlow Team’s [Flowers dataset](https://www.tensorflow.org/datasets/catalog/tf_flowers) (2019). The [TensorFlow tutorial](https://www.tensorflow.org/tutorials/load_data/images) links to the [original archive](https://storage.googleapis.com/download.tensorflow.org/example_images/flower_photos.tgz). Its `LICENSE.txt` supplies the photographer names and Flickr photo URLs below.

**Every photograph is licensed under [Creative Commons Attribution 2.0 Generic](https://creativecommons.org/licenses/by/2.0/).** Each original was centre-cropped, resized to 224 × 224 pixels and combined with the other images into a single JPEG. The original photographers retain their rights. Include these credits, the licence link and a description of any further changes when reusing the pictures.

[View the contact sheet](../static/learn/flowers.jpg) · [Download the machine-readable index](../static/learn/flowers.json)

## Sampling

We require a named author, a CC BY credit and a matching photo-specific link. We order eligible photos by SHA-256 of `rtd-flowers-v1/<relative path>`, using the exact filename and subdirectory from the archive. We take the first 30 eligible examples in each class, in the order daisy, dandelion, rose, sunflower, tulip. We skip previously used Flickr photo IDs, account names and normalized author names across the entire subset.

The resulting 150 distinct Flickr accounts help avoid putting one photographer’s work on both sides of the split. Different accounts may belong to the same person. Cropping can remove identifying features. The subset is small and class-balanced, so its results describe this exercise only. Neither predictions nor test scores determine which photos are included.

## Rebuild

Use Node.js 22 or newer, tar, FFmpeg and curl. Run from the repository root.

```sh
node scripts/prepare_flowers.mjs
```

To reuse an existing download, pass the archive path as the first argument. The script checks the full archive before extracting it into a temporary directory. It regenerates the contact sheet, JSON index and this document. The published sheet was encoded with FFmpeg 9.0.2. Encoder versions can produce different bytes. Rebuild the associated embeddings and offline manifest when updating the data.

| File | SHA-256 |
|---|---|
| `flower_photos.tgz` | `4c54ace7911aaffe13a365c34f650e71dd5bf1be0a58b464e5a7183e3e595d9c` |
| `flowers.jpg` | `2d89d0e442dd30fa90de8f5c74e3d96faee01c7194d7900ffbd61196c6b4af51` |

## Photo credits

Rows and columns start at 1 in the upper left of the contact sheet. The JSON index lists the same photos from left to right, then top to bottom. All photos below use [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/).

| Row, column | Class | Photographer | Original |
|---|---|---|---|
| 1, 1 | daisy | maf04 | [Photo 22873310415](https://www.flickr.com/photos/maf04/22873310415/) |
| 1, 2 | daisy | DncnH | [Photo 14088053307](https://www.flickr.com/photos/duncanh1/14088053307/) |
| 1, 3 | daisy | Rose Braverman | [Photo 6776075110](https://www.flickr.com/photos/rose_braverman/6776075110/) |
| 1, 4 | daisy | Dhilung Kirat | [Photo 3504430338](https://www.flickr.com/photos/dhilung/3504430338/) |
| 1, 5 | daisy | Balaji Photography - 3,000,000 Views and Growing | [Photo 2573240560](https://www.flickr.com/photos/bbalaji/2573240560/) |
| 1, 6 | daisy | Catherine Singleton | [Photo 5626784099](https://www.flickr.com/photos/s1ng0/5626784099/) |
| 1, 7 | daisy | Paul VanDerWerf | [Photo 19544831049](https://www.flickr.com/photos/pavdw/19544831049/) |
| 1, 8 | daisy | Ian Muttoo | [Photo 2632216904](https://www.flickr.com/photos/imuttoo/2632216904/) |
| 1, 9 | daisy | Kai Lehmann &#91;thank you for 530k views :-D&#93; | [Photo 12193032636](https://www.flickr.com/photos/kailehmann/12193032636/) |
| 1, 10 | daisy | Image Catalog | [Photo 18023717391](https://www.flickr.com/photos/image-catalog/18023717391/) |
| 2, 1 | daisy | Neal Fowler | [Photo 4413849849](https://www.flickr.com/photos/31878512@N06/4413849849/) |
| 2, 2 | daisy | Serena | [Photo 2481823240](https://www.flickr.com/photos/zenera/2481823240/) |
| 2, 3 | daisy | Upupa4me | [Photo 8645839873](https://www.flickr.com/photos/meanderingwa/8645839873/) |
| 2, 4 | daisy | Swallowtail Garden Seeds | [Photo 16482676953](https://www.flickr.com/photos/swallowtailgardenseeds/16482676953/) |
| 2, 5 | daisy | Audrey | [Photo 2611119198](https://www.flickr.com/photos/audreyjm529/2611119198/) |
| 2, 6 | daisy | Phil Sellens | [Photo 3356112863](https://www.flickr.com/photos/phil_sellens/3356112863/) |
| 2, 7 | daisy | Garry Knight | [Photo 5853276960](https://www.flickr.com/photos/garryknight/5853276960/) |
| 2, 8 | daisy | Rob Nunn | [Photo 2579018590](https://www.flickr.com/photos/scalespeeder/2579018590/) |
| 2, 9 | daisy | Lorraine# | [Photo 4861391074](https://www.flickr.com/photos/lorraineemmans/4861391074/) |
| 2, 10 | daisy | Randen Pederson | [Photo 102841525](https://www.flickr.com/photos/chefranden/102841525/) |
| 3, 1 | daisy | John Morgan | [Photo 4646886118](https://www.flickr.com/photos/aidanmorgan/4646886118/) |
| 3, 2 | daisy | Jeff Fenton | [Photo 7189043225](https://www.flickr.com/photos/ealingjeff/7189043225/) |
| 3, 3 | daisy | Andrew | [Photo 8709110478](https://www.flickr.com/photos/bud_um_tiss/8709110478/) |
| 3, 4 | daisy | Javcon117* | [Photo 5434914569](https://www.flickr.com/photos/javcon117/5434914569/) |
| 3, 5 | daisy | minniemouseaunt | [Photo 9242705328](https://www.flickr.com/photos/minniemouseaunt/9242705328/) |
| 3, 6 | daisy | Ingrid Taylar | [Photo 4544110929](https://www.flickr.com/photos/taylar/4544110929/) |
| 3, 7 | daisy | Madalena Pestana | [Photo 512477177](https://www.flickr.com/photos/madalena_pestana/512477177/) |
| 3, 8 | daisy | South African Tourism | [Photo 10993818044](https://www.flickr.com/photos/south-african-tourism/10993818044/) |
| 3, 9 | daisy | Je suis Eli | [Photo 8709535323](https://www.flickr.com/photos/55578839@N04/8709535323/) |
| 3, 10 | daisy | frankieleon | [Photo 7133935763](https://www.flickr.com/photos/armydre2008/7133935763/) |
| 4, 1 | dandelion | Tony Alter | [Photo 16237158409](https://www.flickr.com/photos/78428166@N00/16237158409/) |
| 4, 2 | dandelion | BK | [Photo 13946048982](https://www.flickr.com/photos/pictoquotes/13946048982/) |
| 4, 3 | dandelion | h.d.lange | [Photo 4953240903](https://www.flickr.com/photos/hdlange/4953240903/) |
| 4, 4 | dandelion | jolly_janner | [Photo 3451646670](https://www.flickr.com/photos/34527231@N06/3451646670/) |
| 4, 5 | dandelion | Benson Kua | [Photo 2517777524](https://www.flickr.com/photos/bensonkua/2517777524/) |
| 4, 6 | dandelion | Marcelo César Augusto Romeo | [Photo 3365850019](https://www.flickr.com/photos/tanozzo/3365850019/) |
| 4, 7 | dandelion | Gunilla G | [Photo 17457028309](https://www.flickr.com/photos/nillanilzon/17457028309/) |
| 4, 8 | dandelion | liz west | [Photo 510897767](https://www.flickr.com/photos/calliope/510897767/) |
| 4, 9 | dandelion | Ana Rey | [Photo 8749577087](https://www.flickr.com/photos/anarey/8749577087/) |
| 4, 10 | dandelion | strelitzia --- | [Photo 284497233](https://www.flickr.com/photos/strelitzia/284497233/) |
| 5, 1 | dandelion | Pete | [Photo 14185089716](https://www.flickr.com/photos/comedynose/14185089716/) |
| 5, 2 | dandelion | Kathleen Dagostino | [Photo 4586018734](https://www.flickr.com/photos/kathleencavalaro/4586018734/) |
| 5, 3 | dandelion | lina smith | [Photo 3612582808](https://www.flickr.com/photos/linasmith/3612582808/) |
| 5, 4 | dandelion | Henry_Marion | [Photo 15381511376](https://www.flickr.com/photos/henry_marion/15381511376/) |
| 5, 5 | dandelion | Vlastimil Koutecký | [Photo 10043234166](https://www.flickr.com/photos/vlastimil_koutecky/10043234166/) |
| 5, 6 | dandelion | Mark Michaelis | [Photo 8978962053](https://www.flickr.com/photos/mmichaelis/8978962053/) |
| 5, 7 | dandelion | Nevalenx | [Photo 2476098674](https://www.flickr.com/photos/nevalenx/2476098674/) |
| 5, 8 | dandelion | Gabriel | [Photo 3459346147](https://www.flickr.com/photos/cod_gabriel/3459346147/) |
| 5, 9 | dandelion | Glenn Fleishman | [Photo 2502613166](https://www.flickr.com/photos/glennf/2502613166/) |
| 5, 10 | dandelion | Sheila Sund | [Photo 14576445793](https://www.flickr.com/photos/sheila_sund/14576445793/) |
| 6, 1 | dandelion | maurizio.69 | [Photo 8681388520](https://www.flickr.com/photos/maurizio_69/8681388520/) |
| 6, 2 | dandelion | Cynthia Lou | [Photo 3539077354](https://www.flickr.com/photos/10832613@N03/3539077354/) |
| 6, 3 | dandelion | RBerteig | [Photo 98992760](https://www.flickr.com/photos/rberteig/98992760/) |
| 6, 4 | dandelion | Erich Ferdinand | [Photo 13471273823](https://www.flickr.com/photos/erix/13471273823/) |
| 6, 5 | dandelion | Susanne Nilsson | [Photo 19602790836](https://www.flickr.com/photos/infomastern/19602790836/) |
| 6, 6 | dandelion | William Warby | [Photo 5109501167](https://www.flickr.com/photos/wwarby/5109501167/) |
| 6, 7 | dandelion | LadyDragonflyCC - &gt;;&lt; | [Photo 6994931102](https://www.flickr.com/photos/ladydragonflyherworld/6994931102/) |
| 6, 8 | dandelion | Jean-Raphaël Guillaumin | [Photo 3419166382](https://www.flickr.com/photos/jrguillaumin/3419166382/) |
| 6, 9 | dandelion | Horia Varlan | [Photo 4265711814](https://www.flickr.com/photos/horiavarlan/4265711814/) |
| 6, 10 | dandelion | unbekannt270 | [Photo 17649230811](https://www.flickr.com/photos/unbekannt270/17649230811/) |
| 7, 1 | rose | KaCey97078 | [Photo 2225411981](https://www.flickr.com/photos/kacey/2225411981/) |
| 7, 2 | rose | u2tryololo | [Photo 5840476802](https://www.flickr.com/photos/lolo65/5840476802/) |
| 7, 3 | rose | Davide Restivo | [Photo 3415176946](https://www.flickr.com/photos/somemixedstuff/3415176946/) |
| 7, 4 | rose | Biodiversity Heritage Library | [Photo 16316557109](https://www.flickr.com/photos/biodivlibrary/16316557109/) |
| 7, 5 | rose | Mark Engelbrecht | [Photo 13342823005](https://www.flickr.com/photos/menegue/13342823005/) |
| 7, 6 | rose | Kelly Hunter | [Photo 9609569441](https://www.flickr.com/photos/inspirekelly/9609569441/) |
| 7, 7 | rose | tdlucas5000 | [Photo 17165596357](https://www.flickr.com/photos/tdlucas5000/17165596357/) |
| 7, 8 | rose | Clyde Robinson | [Photo 4735314389](https://www.flickr.com/photos/crobj/4735314389/) |
| 7, 9 | rose | Malte Sörensen | [Photo 4765063233](https://www.flickr.com/photos/malte_s/4765063233/) |
| 7, 10 | rose | Sudarshan V | [Photo 2788276815](https://www.flickr.com/photos/chitrasudar/2788276815/) |
| 8, 1 | rose | Prayitno / Thank you for (9 millions +) views | [Photo 15901230359](https://www.flickr.com/photos/prayitnophotography/15901230359/) |
| 8, 2 | rose | WiLPrZ | [Photo 8671682526](https://www.flickr.com/photos/wilprz/8671682526/) |
| 8, 3 | rose | ellhoisa | [Photo 898102603](https://www.flickr.com/photos/51456203@N00/898102603/) |
| 8, 4 | rose | Sherry's Rose Cottage | [Photo 2409069862](https://www.flickr.com/photos/sherrysrosecottage/2409069862/) |
| 8, 5 | rose | Don Graham | [Photo 11102341464](https://www.flickr.com/photos/23155134@N06/11102341464/) |
| 8, 6 | rose | brian.ch | [Photo 3873271620](https://www.flickr.com/photos/zomgitsbrian/3873271620/) |
| 8, 7 | rose | Oh Nuts | [Photo 3526860692](https://www.flickr.com/photos/ohnuts/3526860692/) |
| 8, 8 | rose | Larry Johnson | [Photo 4609166128](https://www.flickr.com/photos/drljohnson/4609166128/) |
| 8, 9 | rose | C.P.Storm | [Photo 394990940](https://www.flickr.com/photos/cpstorm/394990940/) |
| 8, 10 | rose | ruurmo | [Photo 145862135](https://www.flickr.com/photos/rufino_uribe/145862135/) |
| 9, 1 | rose | mags | [Photo 5088766459](https://www.flickr.com/photos/mags_eb/5088766459/) |
| 9, 2 | rose | Iqbal Osman | [Photo 16018886851](https://www.flickr.com/photos/82066314@N06/16018886851/) |
| 9, 3 | rose | Antony Stanley | [Photo 3713368809](https://www.flickr.com/photos/antonystanley/3713368809/) |
| 9, 4 | rose | Patrik Nygren | [Photo 13264214185](https://www.flickr.com/photos/lattefarsan/13264214185/) |
| 9, 5 | rose | Teresa Grau Ros | [Photo 17062080069](https://www.flickr.com/photos/teresa_grau_ros/17062080069/) |
| 9, 6 | rose | Aart van Bezooyen | [Photo 110472418](https://www.flickr.com/photos/materialboy/110472418/) |
| 9, 7 | rose | { pranav } | [Photo 3661675690](https://www.flickr.com/photos/neychurluvr/3661675690/) |
| 9, 8 | rose | Parvin | [Photo 3500121696](https://www.flickr.com/photos/55948751@N00/3500121696/) |
| 9, 9 | rose | greyloch | [Photo 14683774134](https://www.flickr.com/photos/greyloch/14683774134/) |
| 9, 10 | rose | Phil Roeder | [Photo 14414100710](https://www.flickr.com/photos/tabor-roeder/14414100710/) |
| 10, 1 | sunflower | Ben+Sam | [Photo 3001531316](https://www.flickr.com/photos/wlscience/3001531316/) |
| 10, 2 | sunflower | RD_Elsie | [Photo 19697910486](https://www.flickr.com/photos/25168691@N06/19697910486/) |
| 10, 3 | sunflower | Rob and Stephanie Levy | [Photo 274848710](https://www.flickr.com/photos/robandstephanielevy/274848710/) |
| 10, 4 | sunflower | Jereme Rauckman | [Photo 20905163782](https://www.flickr.com/photos/rauckhaus/20905163782/) |
| 10, 5 | sunflower | Guillaume Baviere | [Photo 15266715291](https://www.flickr.com/photos/84554176@N00/15266715291/) |
| 10, 6 | sunflower | Forsaken Fotos | [Photo 9485002920](https://www.flickr.com/photos/55229469@N07/9485002920/) |
| 10, 7 | sunflower | garlandcannon | [Photo 4080112931](https://www.flickr.com/photos/garlandcannon/4080112931/) |
| 10, 8 | sunflower | tsaiproject | [Photo 16143151468](https://www.flickr.com/photos/tsaiproject/16143151468/) |
| 10, 9 | sunflower | Andy Hay | [Photo 14889779907](https://www.flickr.com/photos/andyhay/14889779907/) |
| 10, 10 | sunflower | Elvert Barnes | [Photo 6482016425](https://www.flickr.com/photos/perspective/6482016425/) |
| 11, 1 | sunflower | Sadie Hernandez | [Photo 3514340206](https://www.flickr.com/photos/sadiediane/3514340206/) |
| 11, 2 | sunflower | Reginald Pentinio | [Photo 20704967595](https://www.flickr.com/photos/reggiepen/20704967595/) |
| 11, 3 | sunflower | John M. P. Knox | [Photo 1880606744](https://www.flickr.com/photos/jmpk/1880606744/) |
| 11, 4 | sunflower | blair_25 | [Photo 3466923719](https://www.flickr.com/photos/blair25/3466923719/) |
| 11, 5 | sunflower | Leonora Enking | [Photo 5979668702](https://www.flickr.com/photos/33037982@N04/5979668702/) |
| 11, 6 | sunflower | Ana Rodríguez  Carrington | [Photo 5556633113](https://www.flickr.com/photos/ana_carrington/5556633113/) |
| 11, 7 | sunflower | Rob Young | [Photo 1240626292](https://www.flickr.com/photos/rob-young/1240626292/) |
| 11, 8 | sunflower | Stephane Mignon | [Photo 8174970894](https://www.flickr.com/photos/topsteph53/8174970894/) |
| 11, 9 | sunflower | Andy / Andrew Fogg | [Photo 7857605684](https://www.flickr.com/photos/ndrwfgg/7857605684/) |
| 11, 10 | sunflower | Dale Cruse | [Photo 8563099326](https://www.flickr.com/photos/dalecruse/8563099326/) |
| 12, 1 | sunflower | Paul Hayday | [Photo 9558632814](https://www.flickr.com/photos/hayzphotos/9558632814/) |
| 12, 2 | sunflower | Patrick Feller | [Photo 8705462313](https://www.flickr.com/photos/nakrnsm/8705462313/) |
| 12, 3 | sunflower | Chris Brown | [Photo 9231555352](https://www.flickr.com/photos/zoonabar/9231555352/) |
| 12, 4 | sunflower | Shevchenko Alexander | [Photo 4160805260](https://www.flickr.com/photos/sheva4ever/4160805260/) |
| 12, 5 | sunflower | Rob Bertholf | [Photo 20777358950](https://www.flickr.com/photos/robbertholf/20777358950/) |
| 12, 6 | sunflower | Erik Drost | [Photo 15241052342](https://www.flickr.com/photos/edrost88/15241052342/) |
| 12, 7 | sunflower | jim simonson | [Photo 4933230547](https://www.flickr.com/photos/rocketjim54/4933230547/) |
| 12, 8 | sunflower | Don LaVange | [Photo 3883895985](https://www.flickr.com/photos/wickenden/3883895985/) |
| 12, 9 | sunflower | rochelle hartman | [Photo 4816636411](https://www.flickr.com/photos/tinfoilraccoon/4816636411/) |
| 12, 10 | sunflower | Erik Paakspuu | [Photo 9783416751](https://www.flickr.com/photos/kosmonaut42/9783416751/) |
| 13, 1 | tulip | PS-OV-ART Patty Sue O'Hair-Vicknair, Artist | [Photo 8712270243](https://www.flickr.com/photos/psovart/8712270243/) |
| 13, 2 | tulip | Rachel Kramer | [Photo 5716293002](https://www.flickr.com/photos/rkramer62/5716293002/) |
| 13, 3 | tulip | bark | [Photo 5811004432](https://www.flickr.com/photos/barkbud/5811004432/) |
| 13, 4 | tulip | Deb Watson | [Photo 2421740440](https://www.flickr.com/photos/debiwatson/2421740440/) |
| 13, 5 | tulip | Andreas. | [Photo 146884869](https://www.flickr.com/photos/124330160/146884869/) |
| 13, 6 | tulip | Nikita Kravchuk | [Photo 4644110077](https://www.flickr.com/photos/mi55er/4644110077/) |
| 13, 7 | tulip | John Talbot | [Photo 779359602](https://www.flickr.com/photos/laserstars/779359602/) |
| 13, 8 | tulip | Dan Kamminga | [Photo 11746367](https://www.flickr.com/photos/dankamminga/11746367/) |
| 13, 9 | tulip | gnuckx | [Photo 5674167473](https://www.flickr.com/photos/gnuckx/5674167473/) |
| 13, 10 | tulip | Vladimir Kud | [Photo 17408197905](https://www.flickr.com/photos/131947100@N08/17408197905/) |
| 14, 1 | tulip | *Ann Gordon | [Photo 2374855021](https://www.flickr.com/photos/75976921@N00/2374855021/) |
| 14, 2 | tulip | T.Kiya | [Photo 16644790896](https://www.flickr.com/photos/cq-biker/16644790896/) |
| 14, 3 | tulip | Marit &amp; Toomas Hinnosaar | [Photo 16751015081](https://www.flickr.com/photos/hinnosaar/16751015081/) |
| 14, 4 | tulip | Roman Boed | [Photo 17189456156](https://www.flickr.com/photos/romanboed/17189456156/) |
| 14, 5 | tulip | Blondinrikard Fröberg | [Photo 17012955700](https://www.flickr.com/photos/blondinrikard/17012955700/) |
| 14, 6 | tulip | Franklin Heijnen | [Photo 2426849837](https://www.flickr.com/photos/franklinheijnen/2426849837/) |
| 14, 7 | tulip | Ted | [Photo 7042692841](https://www.flickr.com/photos/frted/7042692841/) |
| 14, 8 | tulip | Andrea_44 | [Photo 4546316433](https://www.flickr.com/photos/andrea_44/4546316433/) |
| 14, 9 | tulip | Paul Haahr | [Photo 5891485349](https://www.flickr.com/photos/haahr/5891485349/) |
| 14, 10 | tulip | Spencer Means | [Photo 7775145448](https://www.flickr.com/photos/hunky_punk/7775145448/) |
| 15, 1 | tulip | betancourt | [Photo 14078067903](https://www.flickr.com/photos/thebetancourts/14078067903/) |
| 15, 2 | tulip | Sigfrid  Lundberg | [Photo 6998661030](https://www.flickr.com/photos/sigfridlundberg/6998661030/) |
| 15, 3 | tulip | Michela Simoncini | [Photo 3502615974](https://www.flickr.com/photos/comunicati/3502615974/) |
| 15, 4 | tulip | Alan Light | [Photo 3511104954](https://www.flickr.com/photos/alan-light/3511104954/) |
| 15, 5 | tulip | Singh | [Photo 5603625247](https://www.flickr.com/photos/singhmv/5603625247/) |
| 15, 6 | tulip | Nahid V | [Photo 14097366955](https://www.flickr.com/photos/nahidv/14097366955/) |
| 15, 7 | tulip | Bill Young | [Photo 7144016605](https://www.flickr.com/photos/by_photo/7144016605/) |
| 15, 8 | tulip | MelisaTG | [Photo 14087860553](https://www.flickr.com/photos/melisatg/14087860553/) |
| 15, 9 | tulip | Francesca Cappa | [Photo 15275144259](https://www.flickr.com/photos/phalaenopsisaphrodite523/15275144259/) |
| 15, 10 | tulip | digital cat | [Photo 4571353297](https://www.flickr.com/photos/14646075@N03/4571353297/) |
