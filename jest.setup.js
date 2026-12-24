/* global jest -- this file runs inside jest, which supplies it */
// Apple's rating prompt is native: in tests it is never available, so nothing is asked unless a test mocks it.
jest.mock('expo-store-review', () => ({ isAvailableAsync: async () => false, requestReview: async () => {} }));
// The story inside the app is found by expo-asset, which needs the real React Native: the importer's tests put a file here
// instead (first-book.test.ts). story.test.ts loads the real one.
jest.mock('./src/lib/story-file', () => ({ storyFile: async () => 'file:///phone/Spokeshelf.app/the-open-window.m4a' }));
