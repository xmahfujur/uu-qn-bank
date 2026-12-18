import type { User } from 'firebase/auth';
import type { UserProfile } from '../types';

export function googleAccountPhoto(user?: Pick<User, 'photoURL' | 'providerData'> | null) {
  return user?.providerData.find(provider => provider.providerId === 'google.com')?.photoURL ||
    user?.photoURL || '';
}

// Older profiles stored a URL without recording whether the user chose it.
export function resolveProfilePhoto(googleURL: string, saved?: Pick<UserProfile, 'photoURL' | 'photoSource'>) {
  const url = saved?.photoURL?.trim() || '';
  const generated = /^https?:\/\/(api\.dicebear\.com|ui-avatars\.com)\//i.test(url);
  const fromGoogle = /^https?:\/\/(?:[\w-]+\.)*googleusercontent\.com\//i.test(url);
  const custom = saved?.photoSource === 'custom' ||
    (!saved?.photoSource && !generated && !fromGoogle && url !== googleURL);
  if (url && custom) return { photoSource: 'custom', photoURL: url } as const;
  return { photoSource: 'google', photoURL: googleURL || (generated ? '' : url) } as const;
}
