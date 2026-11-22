# Vendored Maslow design system

These files are copied byte-for-byte from the Maslow Brand OS 1.1.0 design system. Do not edit them here;
update the source and re-copy. App-specific density rules live in `../app.css`.

- Origin: `/Users/kesh/Documents/CodeVault/Maslow Design System/` (git commit `5b967db279ab73df2469d97be143cf811dec0e18`, 2026-08-19)
- `tokens/{colors,typography,spacing,fonts}.css` ← `tokens/*.css`
- `assets/fonts/*.ttf` ← `assets/fonts/*.ttf` (kept at the same relative path so `fonts.css`'s `../assets/fonts/...` URLs resolve)

SHA-256 at vendoring time (2026-11-21):

```
c447cb56746bae5ae139b595c5f50bfd08ae426c31930ac3fa11a4e51f5de51b  tokens/colors.css
1b45fb240b7c11ecc0ebc8da0defcde1d92c84387d333c6631760d0af3d99f1d  tokens/typography.css
5a6b10b8a1fe7781643718fa5f3192bf225a9c262f356232651dd8800544fa5f  tokens/spacing.css
febdbc28eed933c15e080e5be562994d1056fc29cc17917eda4ab934863030ce  tokens/fonts.css
8cd08d97e89c24d0aa92edd2f0f4c8ee6195eee9b7c9f154865a58b02f0c1c0d  assets/fonts/DMSans-Variable.ttf
a9b4c49bb299e05b5f6c481e7fb5e78943d2793249a0c8874ab574a2d1ea6755  assets/fonts/IBMPlexMono-Medium.ttf
6a3412f058c7d8dfd9170c41e85ade48e5156ecb89356110ca57a0a27734af46  assets/fonts/IBMPlexMono-Regular.ttf
d0639be45d0af36e798172419d7bd173c4bd4f29e2b76cbb69db1d11bf8b0a40  assets/fonts/Manrope-Variable.ttf
```

Fonts: Manrope (OFL); DM Sans and IBM Plex Mono are the design system's licensed stand-ins (see `tokens/fonts.css`).
