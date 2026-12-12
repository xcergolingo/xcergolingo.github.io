# Bonbon Rally — GoLingo

Play: <https://xcergolingo.github.io/games/bonbon-rally/>

A language-learning adaptation of [lxfater/bonbon-rally](https://github.com/lxfater/bonbon-rally). The original candy world, rabbit kart, five opponents, three-lap race, drift boosts, jumps, stars, minimap, autopilot, and race results are preserved.

## Standalone source

`index.html` contains the complete playable source, including Three.js, embedded fonts, game artwork, CSS, and JavaScript. Serve it with any static web server; no build step, CDN, package install, or API key is required. The browser needs WebGL 2. Speech uses installed device voices or the recorded audio URLs in the lesson.

## Learning and controls

- Pass vocabulary gates to advance through a lesson. Current speech finishes before a gate advances the item.
- Words repeat as words; sentence-only items repeat the entire sentence. Repeat starts enabled, with a configurable 0.5-second pause after audio ends.
- Show translations, show example sentences, hide the vocabulary panel, or import a JSON lesson using **Lesson**.
- Tap a token to speak from it to the end; double-tap to repeat that token.
- Steer with the mobile wheel, A/D, or arrow keys. Brake with the Brake button, S, or Down. Drift with the Drift button, Space, or Shift while steering.
- Use Autopilot or T for automatic driving. P/Escape pauses, R returns to the start, and M toggles race sound. Race sound starts muted for clearer lesson audio.

## GoLingo lesson loading

Both gallery launch links use `data-lesson-key="data"`, `data-lesson-format="word-pack"`, and `target="_self"`. The game accepts the URL fragment `#data=` followed by an encoded JSON lesson, for example:

```json
{
  "primaryLanguage": "en",
  "learningLanguage": "ja",
  "words": [
    {
      "id": "101",
      "word": "水",
      "translation": "water",
      "sentence": "水を飲みます。",
      "sentenceTranslation": "I drink water."
    }
  ]
}
```

The query string and fragment also accept `golingoLesson`, `golingoData`, `gameData`, `words`, and `json`. Supported host APIs include `GoLingoGame.importWords`, `GoLingoGame.loadLesson`, `GoLingoBridge.load`, `GoLingoBridge.loadLesson`, `setGoLingoData`, `receiveGoLingoData`, `loadGoLingoData`, and `setLearningData`.

## Gallery and sharing

The stable gallery ID is `bonbon-rally`. Its card is registered through `games/index.html`, with artwork in `games/media/bonbon-rally.jpg`. The share page is in `games/share/bonbon-rally/`, registered in `games/share/catalog.js`. Its redirect preserves lesson, referral, query, and fragment data through the gallery's normal launch flow.

The cover is promotional illustration, not a gameplay screenshot. Its declared dimensions match the full 1672 × 941 JPEG.

## Credits and checks

Original game: [Bonbon Rally](https://lxfater.github.io/bonbon-rally/) by lxfater. The original source attribution and bundled Three.js/font notices remain in the HTML. GoLingo adds lesson handling, speech controls, vocabulary gates, and wheel controls.

Before publication, the race simulation, audio/lesson behavior, long-sentence completion, and integration checks passed. Interface checks used a labelled renderer stub because the test browser lacked WebGL; this is not included in the published game. Physical-device graphics and speech remain dependent on browser and voice support.
