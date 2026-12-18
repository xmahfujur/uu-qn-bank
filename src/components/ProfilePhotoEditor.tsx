import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Upload } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { auth, db } from '../firebase/config';
import type { UserProfile } from '../types';
import { prepareProfilePhoto, uploadSingleImageToImgBB } from '../utils/imageUploader';
import { googleAccountPhoto } from '../utils/profilePhoto';
import UserAvatar from './UserAvatar';

type Photo = Required<Pick<UserProfile, 'photoURL' | 'photoSource'>>;

export default function ProfilePhotoEditor({ user, onSaved }: {
  user: UserProfile;
  onSaved: (photo: Photo) => void;
}) {
  const googleURL = auth.currentUser?.uid === user.uid ? googleAccountPhoto(auth.currentUser) : '';
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState('');
  const [choice, setChoice] = useState<Photo>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [link, setLink] = useState('');

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function reset() {
    setFile(undefined);
    setPreview('');
    setChoice(undefined);
    setError('');
    setShowLink(false);
    setLink('');
  }

  async function selectFile(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    if (!selected) return;
    e.target.value = '';
    reset();
    setBusy('Preparing photo…');
    try {
      setFile(await prepareProfilePhoto(selected));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot read this photo.');
    } finally {
      setBusy('');
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    let photo = choice;
    try {
      if (!photo && file) {
        setBusy('Uploading to ImgBB…');
        photo = { photoURL: await uploadSingleImageToImgBB(file), photoSource: 'custom' };
        // A failed database write can be retried without uploading the same file twice.
        setChoice(photo);
      } else if (showLink) {
        if (!/^https:\/\//i.test(link.trim())) {
          setError('Enter an HTTPS image link.');
          return;
        }
        photo = { photoURL: link.trim(), photoSource: 'custom' };
      }
      if (!photo) return;
      setBusy('Saving photo…');
      await updateDoc(doc(db, 'users', user.uid), photo);
      reset();
      onSaved(photo);
    } catch {
      setError(photo ? 'Could not save the photo. Try saving again.' : 'Upload failed. Check your connection and try again.');
    } finally {
      setBusy('');
    }
  }

  const changed = Boolean(file || choice || showLink);
  return (
    <form onSubmit={save} className="w-full space-y-3" aria-label="Profile photo">
      <fieldset disabled={!!busy} className="min-w-0 flex flex-col items-center gap-3 disabled:opacity-70">
        <input ref={input} type="file" className="hidden" aria-label="Choose profile photo"
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={selectFile} />
        <button type="button" aria-label="Change profile photo" className="relative rounded-full cursor-pointer"
          onClick={() => input.current?.click()}>
          <UserAvatar src={preview || choice?.photoURL || user.photoURL} username={user.username} size="xl"
            className="ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-slate-950 shadow-md" />
          <span className="absolute bottom-0 -right-1 p-2 rounded-full bg-indigo-600 text-white ring-2 ring-white dark:ring-slate-950">
            <Camera className="w-4 h-4" />
          </span>
        </button>
        <button type="button" onClick={() => input.current?.click()}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 px-4 py-2 text-sm font-semibold cursor-pointer">
          <Upload className="w-4 h-4" /> Upload photo
        </button>
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
          {googleURL && (user.photoURL !== googleURL || user.photoSource === 'custom' || changed) && (
            <button type="button" className="cursor-pointer hover:underline"
              onClick={() => { reset(); setChoice({ photoURL: googleURL, photoSource: 'google' }); }}>
              Use Google photo
            </button>
          )}
          {!showLink && (
            <button type="button" className="cursor-pointer hover:underline"
              onClick={() => { reset(); setShowLink(true); }}>Use image link</button>
          )}
        </div>
        {showLink && (
          <input id="edit-profile-photo-input" aria-label="Photo URL" type="url" required placeholder="https://…"
            value={link} onChange={e => setLink(e.target.value)}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-sm text-slate-800 dark:text-white" />
        )}
        {file && <p className="text-xs text-slate-500 dark:text-slate-400">Save to upload this photo to ImgBB and show it on your public profile.</p>}
        {changed && (
          <div className="flex items-center gap-3 text-xs font-semibold">
            <button type="button" onClick={reset} className="px-2 py-2 text-slate-500 dark:text-slate-300 cursor-pointer">Cancel</button>
            <button type="submit" className="rounded-lg px-4 py-2 text-white bg-indigo-600 hover:bg-indigo-700 cursor-pointer">Save photo</button>
          </div>
        )}
      </fieldset>
      {busy && <p role="status" className="flex items-center justify-center gap-2 text-xs text-indigo-600 dark:text-indigo-300">
        <Loader2 className="w-4 h-4 animate-spin" /> {busy}
      </p>}
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </form>
  );
}
