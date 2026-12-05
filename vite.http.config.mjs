// Same as vite.config.mjs but plain http, to reach records saved under the old
// http address before switching to https (`npm run preview:lan:http`).
import config from "./vite.config.mjs";

export default { ...config, preview: { ...config.preview, https: undefined } };
