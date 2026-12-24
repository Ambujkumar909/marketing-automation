// The one place a video maker plugs in. None is chosen yet, so this list is empty and Relay makes photos and
// carousels, prepares videos people upload, and calls no video service.
//
// To add one, write a maker and list it here:
//   {
//     name: 'shown in Settings',
//     available: () => Boolean(its key is configured),
//     // What it would cost before anything is spent; Relay stops at the workspace's limit.
//     estimate: ({ seconds }) => ({ inr }),
//     // script: { shots: [{ seconds, picture, voice }], cast, product }; files: approved stills and the pack.
//     // Returns the finished clip. Relay then runs it through the renderer's /video step, as for an upload.
//     make: async ({ script, files, signal }) => ({ mime: 'video/mp4', bytes, costInr }),
//   }
// It must keep the real pack out of the model's hands: the pack is added afterwards from the approved cutout.
const makers = []

export const videoMaker = (list = makers) => list.find((m) => m.available()) || null
