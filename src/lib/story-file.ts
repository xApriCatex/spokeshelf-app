// Where the story that comes with the app (story.ts) lies on the phone: inside the app itself, so it needs no connection.
// On its own because expo-asset needs the whole of React Native, which the importer's tests stand in for (jest.setup.js).
import { Asset } from 'expo-asset';

export async function storyFile(): Promise<string> {
  const { localUri } = await Asset.fromModule(require('../../assets/story/the-open-window.m4a')).downloadAsync();
  if (!localUri) throw new Error('the story is not in this copy of the app');
  return localUri;
}
