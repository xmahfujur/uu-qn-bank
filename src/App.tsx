import React, { useState, useEffect, useMemo } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  getDocs,
  doc,
  updateDoc,
  onSnapshot,
  query,
  where
} from 'firebase/firestore';
import {
  auth,
  db,
  finishGoogleRedirect,
  prepareGoogleSignIn,
  syncUserProfile,
  AuthErrorInfo
} from './firebase/config';
import { Department, Batch, Semester, UserProfile } from './types';
import { academicCatalog } from './utils/academicCatalog';
import { AcademicCatalog } from './components/AcademicCatalog';
import { recordSiteVisit } from './utils/visitorAnalytics';
import { googleAccountPhoto, resolveProfilePhoto } from './utils/profilePhoto';

// Import modular sub-components
import Layout from './components/Layout';
import { InboxProvider } from './components/Inbox';
import Hero from './components/Hero';
import Dashboard from './components/Dashboard';
import Profile from './components/Profile';
import AdminPanel from './components/AdminPanel';
import Leaderboard from './components/Leaderboard';
import QuestionDetail from './components/QuestionDetail';
import UploadModal from './components/UploadModal';
import FacultyRanking from './components/FacultyRanking';
import AcademicCalendar from './components/AcademicCalendar';
import PublicProfile from './components/PublicProfile';

function paperFromLocation() {
  return window.location.pathname.match(/^\/papers\/([\w-]{1,128})\/?$/)?.[1] || null;
}

export default function App() {
  // Authentication State (onAuthStateChanged is the single source of truth)
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<AuthErrorInfo | null>(null);

  // Active View router
  const [activeView, setActiveView] = useState<
    'landing' | 'dashboard' | 'profile' | 'admin' | 'leaderboard' | 'faculty' | 'calendar'
  >('dashboard');
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(paperFromLocation);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadCatalog, setLoadCatalog] = useState(!selectedQuestionId);
  const [viewedUserProfile, setViewedUserProfile] = useState<{
    uid: string;
    fallbackUsername?: string;
    fallbackPhotoURL?: string;
  } | null>(null);

  // Global Academic Data Lists
  const [rawDepartments, setDepartments] = useState<Department[]>([]);
  const [rawBatches, setBatches] = useState<Batch[]>([]);
  const [rawSemesters, setSemesters] = useState<Semester[]>([]);
  const catalog = useMemo(() => academicCatalog(rawDepartments, rawBatches, rawSemesters),
    [rawDepartments, rawBatches, rawSemesters]);
  const { departments, batches, semesters } = catalog;
  const [academicLoading, setAcademicLoading] = useState(true);

  // Floating Universal Upload Modal state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [, setRefreshDashboardTrigger] = useState(0);

  // Helper for question detail navigation with history push state
  const handleNavigateToQuestion = (id: string | null) => {
    if (id) {
      window.history.pushState({ type: 'question_detail', questionId: id }, '', '/papers/' + encodeURIComponent(id));
      setSelectedQuestionId(id);
    } else {
      if (window.history.state?.type === 'question_detail') {
        window.history.back();
      } else {
        if (paperFromLocation()) window.history.replaceState(null, '', '/');
        setSelectedQuestionId(null);
      }
    }
  };

  // Helper for read-only public profile navigation with history push state
  const handleNavigateToUserProfile = (
    uid: string | null,
    fallbackUsername?: string,
    fallbackPhotoURL?: string
  ) => {
    if (uid) {
      window.history.pushState(
        { type: 'public_profile', uid, fallbackUsername, fallbackPhotoURL },
        '', '/'
      );
      setSelectedQuestionId(null);
      setViewedUserProfile({ uid, fallbackUsername, fallbackPhotoURL });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      if (window.history.state?.type === 'public_profile') {
        window.history.back();
      } else {
        setViewedUserProfile(null);
      }
    }
  };

  useEffect(() => {
    recordSiteVisit();
  }, []);

  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      if (e.state && e.state.type === 'question_detail') {
        setSelectedQuestionId(e.state.questionId);
        setViewedUserProfile(null);
      } else if (e.state && e.state.type === 'public_profile') {
        setSelectedQuestionId(null);
        setViewedUserProfile({
          uid: e.state.uid,
          fallbackUsername: e.state.fallbackUsername,
          fallbackPhotoURL: e.state.fallbackPhotoURL
        });
      } else {
        setSelectedQuestionId(paperFromLocation());
        setViewedUserProfile(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!selectedQuestionId || uploadOpen || currentUser) setLoadCatalog(true);
    if (!selectedQuestionId && !paperFromLocation()) {
      document.title = 'UU Question Bank | Uttara University Past Exam Papers';
      document.querySelector('link[rel="canonical"]')?.setAttribute('href', 'https://uuqnbank.vercel.app/');
      document.querySelector('meta[name="description"]')?.setAttribute('content', 'Find Uttara University midterm and final question papers by course, semester and shift. UU Question Bank is managed by the Machine Learning Club (UUMLC).');
    }
  }, [selectedQuestionId, uploadOpen, currentUser]);

  // --- 1. USER AUTH SEED, REDIRECT RESOLUTION & SINGLE-SOURCE-OF-TRUTH LISTENER ---
  useEffect(() => {
    let isMounted = true;
    let unsubUserDoc: (() => void) | null = null;

    prepareGoogleSignIn();
    void finishGoogleRedirect().then(error => {
      if (isMounted && error && !auth.currentUser) setAuthError(error);
    });

    const unsubscribeAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubUserDoc) {
        unsubUserDoc();
        unsubUserDoc = null;
      }

      if (!isMounted) return;

      if (firebaseUser) {
        try {
          const profile = await syncUserProfile(firebaseUser);
          if (!isMounted || auth.currentUser?.uid !== firebaseUser.uid) return;
          setCurrentUser(profile);
          setAuthError(null);

          unsubUserDoc = onSnapshot(
            doc(db, 'users', firebaseUser.uid),
            (docSnap) => {
              if (!isMounted) return;
              if (docSnap.exists()) {
                const data = docSnap.data() as UserProfile;
                const isSuper = firebaseUser.email?.toLowerCase() === 'mr074770@gmail.com';
                const authoritativeUsername = isSuper
                  ? data.username || 'mahfujur'
                  : data.username || profile.username;

                setCurrentUser((prev) => ({
                  ...(prev || profile),
                  ...data,
                  uid: firebaseUser.uid,
                  ...resolveProfilePhoto(googleAccountPhoto(firebaseUser), data),
                  username: authoritativeUsername,
                  role: isSuper ? 'super_admin' : data.role || 'user'
                }));
              }
            },
            (err) => {
              console.warn('User doc snapshot listener error:', err);
            }
          );

          const targetUsername =
            firebaseUser.email?.toLowerCase() === 'mr074770@gmail.com'
              ? 'mahfujur'
              : profile.username;
          if (targetUsername) {
            getDocs(query(collection(db, 'questions'), where('uploadedByUID', '==', firebaseUser.uid)))
              .then((snap) => {
                snap.forEach((qDoc) => {
                  const qData = qDoc.data();
                  if (
                    qData.uploadedByUsername !== targetUsername &&
                    (qData.uploadedByUsername === 'mr074770' || !qData.uploadedByUsername)
                  ) {
                    updateDoc(doc(db, 'questions', qDoc.id), {
                      uploadedByUsername: targetUsername
                    }).catch(() => null);
                  }
                });
              })
              .catch(() => null);
          }

          setActiveView((prev) => (prev === 'landing' ? 'dashboard' : prev));
        } catch (err) {
          console.error('Error syncing auth state profile:', err);
        }
      } else {
        setCurrentUser(null);
      }

      setAuthLoading(false);
    });

    return () => {
      isMounted = false;
      unsubscribeAuth();
      if (unsubUserDoc) unsubUserDoc();
    };
  }, []);

  // --- 2. READ-ONLY ACADEMIC DATA LISTENERS ---
  useEffect(() => {
    if (!loadCatalog) return;
    let deptsInitial = false;
    let batchesInitial = false;
    let semestersInitial = false;

    const checkAllLoaded = () => {
      if (deptsInitial && batchesInitial && semestersInitial) {
        setAcademicLoading(false);
      }
    };

    const unsubDepts = onSnapshot(
      collection(db, 'departments'),
      (snap) => {
        // An empty cached snapshot must never create starter departments.
        const dList: Department[] = [];
        snap.forEach((docSnap) => dList.push({ ...docSnap.data(), id: docSnap.id } as Department));
        setDepartments(dList);
        deptsInitial = true;
        checkAllLoaded();
      },
      (err) => {
        console.error('Departments subscription error:', err);
        deptsInitial = true;
        checkAllLoaded();
      }
    );

    const unsubBatches = onSnapshot(
      collection(db, 'batches'),
      (snap) => {
        const bList: Batch[] = [];
        snap.forEach((docSnap) => bList.push({ ...docSnap.data(), id: docSnap.id } as Batch));
        setBatches(bList);
        batchesInitial = true;
        checkAllLoaded();
      },
      (err) => {
        console.error('Batches subscription error:', err);
        batchesInitial = true;
        checkAllLoaded();
      }
    );

    const unsubSemesters = onSnapshot(
      collection(db, 'semesters'),
      (snap) => {
        const sList: Semester[] = [];
        snap.forEach((docSnap) => sList.push({ ...docSnap.data(), id: docSnap.id } as Semester));
        setSemesters(sList);
        semestersInitial = true;
        checkAllLoaded();
      },
      (err) => {
        console.error('Semesters subscription error:', err);
        semestersInitial = true;
        checkAllLoaded();
      }
    );

    return () => {
      unsubDepts();
      unsubBatches();
      unsubSemesters();
    };
  }, [loadCatalog]);

  // Handle successful upload to trigger catalog updates
  async function handleUploadSuccess() {
    setRefreshDashboardTrigger((prev) => prev + 1);

    if (currentUser) {
      try {
        const userRef = doc(db, 'users', currentUser.uid);
        const nextUploadCount = (currentUser.uploadCount || 0) + 1;
        await updateDoc(userRef, {
          uploadCount: nextUploadCount
        });
      } catch (err) {
        console.error('Failed to update upload count statistic:', err);
      }
    }
  }

  // Synchronous click-stack trigger for Google Login (dispatches synchronous CustomEvent)
  function triggerGoogleLogin() {
    window.dispatchEvent(new CustomEvent('trigger-google-login'));
  }

  return (
    <AcademicCatalog.Provider value={catalog}>
    <InboxProvider key={JSON.stringify([currentUser?.uid, currentUser?.role])} user={currentUser}>
    <Layout
      currentUser={currentUser}
      authError={authError}
      setAuthError={setAuthError}
      activeView={activeView}
      searchQuery={activeView === 'dashboard' && !selectedQuestionId && !viewedUserProfile ? searchQuery : ''}
      onSearch={query => {
        if (activeView !== 'dashboard' || selectedQuestionId || viewedUserProfile) {
          if (paperFromLocation()) window.history.pushState(null, '', '/');
          setSelectedQuestionId(null);
          setViewedUserProfile(null);
          setActiveView('dashboard');
        }
        setSearchQuery(query);
        if (query) window.scrollTo({ top: 0, behavior: 'instant' });
      }}
      setActiveView={(view) => {
        if (paperFromLocation()) window.history.pushState(null, '', '/');
        setSearchQuery('');
        setActiveView(view);
        setSelectedQuestionId(null);
        setViewedUserProfile(null);
      }}
      onOpenUpload={() => setUploadOpen(true)}
    >
      {authLoading || (academicLoading && !selectedQuestionId) ? (
        <div role="status" aria-label="Loading papers" className="min-h-[75vh] max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="motion-safe:animate-pulse space-y-5" aria-hidden>
            <div className="h-8 w-56 bg-slate-200 dark:bg-slate-800 rounded-lg" />
            <div className="h-44 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800" />
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3].map(i => <div key={i} className="h-60 rounded-2xl bg-slate-200/60 dark:bg-slate-900" />)}
            </div>
          </div>
        </div>
      ) : (
        <div className="relative min-h-[70vh]">
          {selectedQuestionId ? (
            <QuestionDetail
              questionId={selectedQuestionId}
              currentUser={currentUser}
              onBack={() => handleNavigateToQuestion(null)}
              onNavigateToQuestion={(id) => handleNavigateToQuestion(id)}
              onNavigateToUserProfile={(uid, username, photoURL) =>
                handleNavigateToUserProfile(uid, username, photoURL)
              }
              onTriggerAuth={triggerGoogleLogin}
            />
          ) : viewedUserProfile ? (
            <PublicProfile
              userId={viewedUserProfile.uid}
              fallbackUsername={viewedUserProfile.fallbackUsername}
              fallbackPhotoURL={viewedUserProfile.fallbackPhotoURL}
              departments={departments}
              semesters={semesters}
              onBack={() => handleNavigateToUserProfile(null)}
              onNavigateToQuestion={(id) => handleNavigateToQuestion(id)}
            />
          ) : (
            <>
              {activeView === 'landing' && (
                <Hero
                  currentUser={currentUser}
                  onNavigateToDashboard={() => setActiveView('dashboard')}
                  onTriggerAuth={triggerGoogleLogin}
                />
              )}

              {activeView === 'dashboard' && (
                <Dashboard
                  searchQuery={searchQuery}
                  setSearchQuery={setSearchQuery}
                  currentUser={currentUser}
                  onNavigateToQuestion={(id) => handleNavigateToQuestion(id)}
                  onNavigateToUserProfile={(uid, username, photoURL) =>
                    handleNavigateToUserProfile(uid, username, photoURL)
                  }
                  departments={departments}
                  batches={batches}
                  semesters={semesters}
                  onTriggerAuth={triggerGoogleLogin}
                  onNavigateToCalendar={() => setActiveView('calendar')}
                />
              )}

              {activeView === 'profile' && currentUser && (
                <Profile
                  currentUser={currentUser}
                  onNavigateToQuestion={(id) => handleNavigateToQuestion(id)}
                  onProfileUpdated={(changes) => setCurrentUser(prev =>
                    prev?.uid === currentUser.uid ? { ...prev, ...changes } : prev
                  )}
                />
              )}

              {activeView === 'admin' &&
                currentUser &&
                (currentUser.role === 'super_admin' || currentUser.role === 'moderator') && (
                  <AdminPanel
                    currentUser={currentUser}
                    onNavigateToQuestion={(id) => setSelectedQuestionId(id)}
                  />
                )}

              {activeView === 'leaderboard' && (
                <Leaderboard
                  currentUser={currentUser}
                  onTriggerAuth={triggerGoogleLogin}
                  onOpenUpload={() => setUploadOpen(true)}
                  onNavigateToProfile={() => setActiveView('profile')}
                />
              )}

              {activeView === 'faculty' && (
                <FacultyRanking
                  currentUser={currentUser}
                  departments={departments}
                  onTriggerAuth={triggerGoogleLogin}
                />
              )}

              {activeView === 'calendar' && (
                <AcademicCalendar
                  currentUser={currentUser}
                  departments={departments}
                  onTriggerAuth={triggerGoogleLogin}
                  onNavigateToDashboardWithFilter={() => {
                    setActiveView('dashboard');
                  }}
                />
              )}
            </>
          )}

          {/* Universal Upload Dialog */}
          <UploadModal
            isOpen={uploadOpen}
            onClose={() => setUploadOpen(false)}
            currentUser={currentUser}
            onUploadSuccess={handleUploadSuccess}
          />
        </div>
      )}
    </Layout>
    </InboxProvider>
    </AcademicCatalog.Provider>
  );
}
