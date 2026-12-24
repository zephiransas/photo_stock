/**
 * ローカル開発用に、Flickr エクスポートと同じ形式のサンプルデータを作る。
 *
 *   pnpm seed:local   # サンプルを作ってローカルの Supabase に取り込む
 *
 * 出力先(既定 .sample-export/)の中身:
 *   account/photo_<id>.json, account/albums.json … メタデータ
 *   photos/<名前>_<id>_o.jpg                     … 画像(色付きの図形と番号)
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const outDir = path.resolve(process.argv[2] ?? ".sample-export");
const COUNT = 150;

// 縦横比のバリエーション(横長が多め)
const SHAPES: [number, number][] = [
  [3, 2],
  [3, 2],
  [4, 3],
  [16, 9],
  [2, 3],
  [1, 1],
  [3, 4],
];

const TITLES = ["夕焼け", "海辺", "路地裏", "桜", "雪景色", "夜景", "港", "山道", "駅", "公園"];

function svg(i: number, w: number, h: number) {
  const hue = (i * 47) % 360;
  const cx = 20 + ((i * 37) % 60);
  const cy = 20 + ((i * 53) % 60);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="hsl(${hue},55%,62%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},50%,30%)"/>
  </linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#g)"/>
  <circle cx="${cx}%" cy="${cy}%" r="${Math.min(w, h) * 0.18}" fill="hsla(${(hue + 180) % 360},70%,85%,0.55)"/>
  <text x="50%" y="54%" font-size="${Math.min(w, h) * 0.16}" text-anchor="middle" fill="white" fill-opacity="0.9" font-family="sans-serif">${i}</text>
</svg>`;
}

async function main() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, "account"), { recursive: true });
  await mkdir(path.join(outDir, "photos"), { recursive: true });

  const ids: string[] = [];
  for (let i = 0; i < COUNT; i++) {
    const id = String(51000000000 + i * 13);
    ids.push(id);
    const [rw, rh] = SHAPES[i % SHAPES.length];
    const scale = 2400 / Math.max(rw, rh);
    const w = Math.round(rw * scale);
    const h = Math.round(rh * scale);

    const jpeg = await sharp(Buffer.from(svg(i, w, h)))
      .jpeg({ quality: 82 })
      .withExif({
        IFD0: { Make: "FUJIFILM", Model: i % 2 ? "X-T5" : "X100VI" },
        IFD2: {
          FNumber: `${[14, 20, 28, 40, 56][i % 5]}/10`,
          ExposureTime: `1/${[60, 125, 250, 500, 1000][i % 5]}`,
          ISOSpeedRatings: String([200, 400, 800, 1600][i % 4]),
          FocalLength: `${[23, 35, 56, 18][i % 4]}/1`,
          LensModel: i % 2 ? "XF35mmF1.4 R" : "XF23mmF2 R WR",
        },
      })
      .toBuffer();

    const title = i % 11 === 0 ? "" : `${TITLES[i % TITLES.length]} ${i}`;
    await writeFile(path.join(outDir, "photos", `sample-${i}_${id}_o.jpg`), jpeg);

    // 投稿は 9 日ごと。撮影は 5 枚ずつ同じ日にする(フォトストリームの撮影日の見出しの下に数枚ずつ並ぶように)
    const imported = new Date(Date.UTC(2015, 0, 1) + i * 9 * 86400000);
    const taken = new Date(Date.UTC(2015, 0, 1) + (Math.floor(i / 5) * 45 - 3) * 86400000 + (9 + (i % 5)) * 3600000);
    const fmt = (d: Date) => d.toISOString().replace("T", " ").slice(0, 19);
    await writeFile(
      path.join(outDir, "account", `photo_${id}.json`),
      JSON.stringify({
        id,
        name: title,
        description: i % 7 === 0 ? `サンプルの説明文です。<br/>写真 ${i} 枚目。` : "",
        date_taken: fmt(taken),
        date_imported: fmt(imported),
        privacy: i % 15 === 14 ? "private" : "public",
        tags: i % 4 === 0 ? [{ tag: "sample" }, { tag: TITLES[i % TITLES.length] }] : [],
      }),
    );
  }

  const pick = (from: number, step: number, n: number) =>
    Array.from({ length: n }, (_, k) => ids[(from + k * step) % COUNT]);
  await writeFile(
    path.join(outDir, "account", "albums.json"),
    JSON.stringify({
      albums: [
        { id: "72157700000001001", title: "旅の記録", description: "あちこち出かけたときの写真", cover_photo: `https://www.flickr.com/photos//${ids[10]}`, photos: pick(0, 2, 70) },
        { id: "72157700000001002", title: "季節の風景", description: "", cover_photo: `https://www.flickr.com/photos//${ids[33]}`, photos: pick(3, 5, 24) },
        { id: "72157700000001003", title: "街角", description: "", cover_photo: "", photos: pick(1, 7, 12) },
        // 非公開の写真(15 枚に 1 枚)だけのアルバム。管理者でログインしているときだけ見える
        { id: "72157700000001004", title: "非公開のアルバム", description: "非公開の写真だけのアルバム", cover_photo: "", photos: pick(14, 15, 10) },
      ],
    }),
  );

  console.log(`サンプルを作成しました: ${outDir}(写真 ${COUNT} 枚、アルバム 4 件)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
