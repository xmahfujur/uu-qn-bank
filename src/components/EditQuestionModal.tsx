import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Upload, 
  AlertCircle, 
  CheckCircle2, 
  Loader2, 
  Image as ImageIcon,
  FileText,
  Plus,
  Pencil,
  Save,
  Zap,
  Trash2,
  ArrowUp,
  ArrowDown,
  GripVertical
} from 'lucide-react';
import { 
  collection, 
  getDocs, 
  doc,
  updateDoc, 
  query, 
  where 
} from 'firebase/firestore';
import { db } from '../firebase/config';
import { Department, Batch, Semester, ExamType, QuestionPaper, PaperShift, paperShift } from '../types';
import { PaperShiftField } from './PaperShiftControls';
import { sortSemestersDescending } from '../utils/semesterSort';
import { sortDepartmentsAlphabetically } from '../utils/departmentSort';
import { formatImageUrl, handleImageError } from '../utils/imageUrl';
import {
  uploadQuestionPage,
  deleteImagesFromImgBB,
  validateImageFile,
  uploadedPageLinks,
  runWithConcurrency,
  UPLOAD_CONCURRENCY_LIMIT
} from '../utils/imageUploader';
import { recordAuditLog } from '../utils/auditLogger';

interface EditQuestionModalProps {
  isOpen: boolean;
  onClose: () => void;
  question: QuestionPaper | null;
  currentUser?: any;
  onSuccess: () => void;
}

export default function EditQuestionModal({ isOpen, onClose, question, currentUser, onSuccess }: EditQuestionModalProps) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);

  // Form State
  const [selectedDept, setSelectedDept] = useState('');
  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('');
  const [examType, setExamType] = useState<ExamType>('Mid');
  const [shift, setShift] = useState<PaperShift>('Day');
  const [courseCode, setCourseCode] = useState('');
  const [courseName, setCourseName] = useState('');
  const [teacher, setTeacher] = useState('');
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const removedPages = useRef<{ url: string; deleteUrl?: string }[]>([]);
  const [deleteUrls, setDeleteUrls] = useState<string[]>([]);
  const [pdfUrl, setPdfUrl] = useState('');

  // File input ref for Add Image Page button
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Status State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Server Upload & Reorder State
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [uploadStatusText, setUploadStatusText] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [draggedPageIndex, setDraggedPageIndex] = useState<number | null>(null);
  const [dragOverPageIndex, setDragOverPageIndex] = useState<number | null>(null);

  const handleReorderPage = (fromIndex: number, toIndex: number) => {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= imageUrls.length ||
      toIndex >= imageUrls.length
    ) {
      return;
    }
    setImageUrls((prev) => {
      const updated = [...prev];
      const [moved] = updated.splice(fromIndex, 1);
      updated.splice(toIndex, 0, moved);
      return updated;
    });
    setDeleteUrls((prev) => {
      if (prev.length === 0) return prev;
      const padded = imageUrls.map((_, idx) => prev[idx] || '');
      const [moved] = padded.splice(fromIndex, 1);
      padded.splice(toIndex, 0, moved);
      return padded;
    });
  };

  // Warn user before closing tab/window during active upload or submission
  useEffect(() => {
    if (!isUploadingFiles && !isSubmitting) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isUploadingFiles, isSubmitting]);

  // Initialize fields when question changes or modal opens
  useEffect(() => {
    if (question && isOpen) {
      setSelectedDept(question.departmentId || '');
      setSelectedBatch(question.batchId || '');
      setSelectedSemester(question.semesterId || '');
      setExamType(question.examType || 'Mid');
      setShift(paperShift(question.shift));
      setCourseCode(question.courseCode === 'N/A' ? '' : question.courseCode || '');
      setCourseName(question.courseName || '');
      setTeacher(question.teacher === 'Not Specified' ? '' : question.teacher || '');
      const urls = question.imageUrls?.length ? question.imageUrls : [question.imageUrl || ''];
      // Legacy documents may have omitted deletion links in the middle.
      const links = uploadedPageLinks(urls.map((uploadedUrl, index) => ({
        uploadedUrl,
        deleteUrl: question.deleteUrls?.length === urls.length ? question.deleteUrls[index] : undefined
      })));
      setImageUrls(links.imageUrls);
      setDeleteUrls(links.deleteUrls);
      removedPages.current = [];
      setPdfUrl(question.pdfUrl || '');
    }
  }, [question, isOpen]);

  // Load Departments
  useEffect(() => {
    async function loadDepts() {
      try {
        const querySnapshot = await getDocs(collection(db, 'departments'));
        const depts: Department[] = [];
        querySnapshot.forEach((doc) => {
          depts.push({ id: doc.id, ...doc.data() } as Department);
        });
        setDepartments(sortDepartmentsAlphabetically(depts));
      } catch (err) {
        console.error('Error loading departments:', err);
      }
    }
    if (isOpen) {
      loadDepts();
    }
  }, [isOpen]);

  // Load Batches when Department changes
  useEffect(() => {
    async function loadBatches() {
      if (!selectedDept) {
        setBatches([]);
        return;
      }
      try {
        const q = query(collection(db, 'batches'), where('departmentId', '==', selectedDept));
        const querySnapshot = await getDocs(q);
        const bList: Batch[] = [];
        querySnapshot.forEach((doc) => {
          bList.push({ id: doc.id, ...doc.data() } as Batch);
        });
        setBatches(bList);
      } catch (err) {
        console.error('Error loading batches:', err);
      }
    }
    if (isOpen && selectedDept) {
      loadBatches();
    }
  }, [selectedDept, isOpen]);

  // Load Semesters when Batch changes
  useEffect(() => {
    async function loadSemesters() {
      if (!selectedBatch) {
        setSemesters([]);
        return;
      }
      try {
        const q = query(collection(db, 'semesters'), where('batchId', '==', selectedBatch));
        const querySnapshot = await getDocs(q);
        const sList: Semester[] = [];
        querySnapshot.forEach((doc) => {
          sList.push({ id: doc.id, ...doc.data() } as Semester);
        });
        setSemesters(sortSemestersDescending(sList));
      } catch (err) {
        console.error('Error loading semesters:', err);
      }
    }
    if (isOpen && selectedBatch) {
      loadSemesters();
    }
  }, [selectedBatch, isOpen]);

  // Handle Drag Events
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  // Handle Drop Event
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      uploadFilesToImgBB(e.dataTransfer.files);
    }
  };

  // Handle File Change Event
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      uploadFilesToImgBB(e.target.files);
      e.target.value = '';
    }
  };

  // Preserve selection order for simultaneous uploads.
  async function uploadFilesToImgBB(files: FileList) {
    if (isSubmitting || isUploadingFiles) return;
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    const validationErrors: string[] = [];
    const seen = new Set<string>();
    const validFiles: File[] = [];

    for (const rawFile of fileArray) {
      const check = validateImageFile(rawFile);
      if (!check.valid) {
        validationErrors.push(check.error || `${rawFile.name}: Invalid image file.`);
        continue;
      }
      const sig = `${rawFile.name}_${rawFile.size}_${rawFile.lastModified}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      validFiles.push(rawFile);
    }

    if (validFiles.length === 0) {
      setNotification({
        type: 'error',
        message: validationErrors[0] || 'Please select valid image files (JPG, PNG, WEBP, GIF, HEIC).'
      });
      return;
    }

    setIsUploadingFiles(true);
    setNotification(null);
    let completed = 0;

    try {
      setUploadStatusText(`Uploading 0 of ${validFiles.length} pages...`);
      const results = await runWithConcurrency(
        validFiles,
        async (rawFile) => {
          const res = await uploadQuestionPage(rawFile);
          completed += 1;
          setUploadStatusText(`Uploaded ${completed} of ${validFiles.length} pages...`);
          return res;
        },
        UPLOAD_CONCURRENCY_LIMIT
      );

      const newUrls: string[] = [];
      const newDeleteUrls: string[] = [];
      const failedNames: string[] = [];

      results.forEach((result, idx) => {
        if (result.status === 'fulfilled') {
          newUrls.push(result.value.url);
          newDeleteUrls.push(result.value.deleteUrl || '');
        } else {
          failedNames.push(validFiles[idx]?.name || `Page ${idx + 1}`);
        }
      });

      if (newUrls.length > 0) {
        setImageUrls((prev) => [...prev, ...newUrls]);
        setDeleteUrls((prev) => [...prev, ...newDeleteUrls]);
      }

      if (failedNames.length > 0 || validationErrors.length > 0) {
        const msgParts: string[] = [];
        if (failedNames.length > 0) {
          const firstFailure = results.find(r => r.status === 'rejected');
          msgParts.push(`Failed to upload: ${failedNames.join(', ')}. ${firstFailure?.reason?.message || ''}`);
        }
        if (validationErrors.length > 0) {
          msgParts.push(validationErrors[0]);
        }
        setNotification({ type: 'error', message: msgParts.join(' ') });
      } else {
        setNotification({
          type: 'success',
          message: `${newUrls.length} ${newUrls.length === 1 ? 'page' : 'pages'} uploaded successfully!`
        });
      }
    } catch (err: any) {
      console.error(err);
      setNotification({ type: 'error', message: err.message || 'Image upload failed.' });
    } finally {
      setIsUploadingFiles(false);
      setUploadStatusText('');
    }
  }

  // Handle form submission
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!question || isSubmitting || isUploadingFiles) return;

    if (!selectedDept || !selectedBatch || !selectedSemester || !courseName.trim() || imageUrls.length === 0) {
      setNotification({ type: 'error', message: 'Please provide at least one valid question page image. If an old page shows expired, please delete it and add a new photo.' });
      return;
    }

    setIsSubmitting(true);
    setNotification(null);

    try {
      const updatedData = {
        courseCode: courseCode.trim() ? courseCode.trim().toUpperCase() : 'N/A',
        courseName: courseName.trim(),
        teacher: teacher.trim() || 'Not Specified',
        imageUrl: imageUrls[0],
        imageUrls,
        deleteUrls,
        pdfUrl: pdfUrl.trim() || null,
        departmentId: selectedDept,
        batchId: selectedBatch,
        semesterId: selectedSemester,
        examType,
        shift
      };

      const docRef = doc(db, 'questions', question.id);
      await updateDoc(docRef, updatedData);
      // A canceled or failed edit must leave published images intact.
      for (const removed of removedPages.current) {
        if (!imageUrls.includes(removed.url) && removed.deleteUrl && !deleteUrls.includes(removed.deleteUrl)) {
          void deleteImagesFromImgBB([removed.deleteUrl], [removed.url]);
        }
      }
      removedPages.current = [];
      
      if (currentUser) {
        await recordAuditLog({
          action: 'UPDATE_PAPER',
          category: 'Papers',
          user: currentUser,
          details: `Updated question paper details & metadata for "${courseCode.trim()} - ${courseName.trim()}".`,
          targetId: question.id,
          targetName: `${courseCode.trim()} - ${courseName.trim()}`,
          metadata: {
            courseCode: courseCode.trim(),
            courseName: courseName.trim(),
            examType,
            previousShift: paperShift(question.shift),
            shift,
            imagesCount: imageUrls.length
          }
        });
      }

      setNotification({ type: 'success', message: 'Question paper updated successfully!' });
      setTimeout(() => {
        onSuccess();
        onClose();
      }, 1500);
    } catch (err: any) {
      console.error('Update error:', err);
      setNotification({ type: 'error', message: err.message || 'Failed to update question paper.' });
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!isOpen || !question) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm overflow-y-auto">
      <div 
        id="edit-modal-container"
        className="w-full max-w-2xl bg-white dark:bg-slate-950 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-950/50 rounded-lg text-indigo-600 dark:text-indigo-400">
              <Pencil className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-xl font-semibold font-display text-slate-900 dark:text-white">Edit Question Paper</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Modify information for "{question.courseName}"</p>
            </div>
          </div>
          <button 
            disabled={isSubmitting || isUploadingFiles}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Form */}
        <form inert={isSubmitting} onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-6">
          {notification && (
            <div className={`p-4 rounded-xl flex items-start gap-3 border ${
              notification.type === 'success' 
                ? 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300 border-emerald-100 dark:border-emerald-900' 
                : 'bg-red-50 dark:bg-red-950/20 text-red-800 dark:text-red-300 border-red-100 dark:border-red-900'
            }`}>
              {notification.type === 'success' ? (
                <CheckCircle2 className="w-5 h-5 flex-shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertCircle className="w-5 h-5 flex-shrink-0 text-red-600 dark:text-red-400" />
              )}
              <span className="text-sm font-medium">{notification.message}</span>
            </div>
          )}

          <PaperShiftField value={shift} onChange={setShift} />

          {/* Academic Selectors Group */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Department *</label>
              <select
                value={selectedDept}
                onChange={(e) => {
                  setSelectedDept(e.target.value);
                  setSelectedBatch('');
                  setSelectedSemester('');
                }}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                required
              >
                <option value="">Select Department</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>{dept.name} ({dept.code})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Batch *</label>
              <select
                value={selectedBatch}
                onChange={(e) => {
                  setSelectedBatch(e.target.value);
                  setSelectedSemester('');
                }}
                disabled={!selectedDept}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                required
              >
                <option value="">Select Batch</option>
                {batches
                  .filter((b) => b.departmentId === selectedDept)
                  .sort((a, b) => {
                    const numA = parseInt(a.name.replace(/\D/g, ''), 10) || 0;
                    const numB = parseInt(b.name.replace(/\D/g, ''), 10) || 0;
                    return numB - numA;
                  })
                  .map((batch) => (
                    <option key={batch.id} value={batch.id}>{batch.name}</option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Semester *</label>
              <select
                value={selectedSemester}
                onChange={(e) => setSelectedSemester(e.target.value)}
                disabled={!selectedBatch}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                required
              >
                <option value="">Select Semester</option>
                {semesters.map((sem) => (
                  <option key={sem.id} value={sem.id}>{sem.name}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Exam Type Selector */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Exam Type *</label>
            <div className="flex gap-4">
              <label className="flex-1 flex items-center justify-center py-2.5 px-4 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors">
                <input 
                  type="radio" 
                  name="editExamType" 
                  value="Mid" 
                  checked={examType === 'Mid'}
                  onChange={() => setExamType('Mid')}
                  className="mr-2 text-indigo-600 focus:ring-indigo-500" 
                />
                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">Mid-Term Exam</span>
              </label>
              <label className="flex-1 flex items-center justify-center py-2.5 px-4 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors">
                <input 
                  type="radio" 
                  name="editExamType" 
                  value="Final" 
                  checked={examType === 'Final'}
                  onChange={() => setExamType('Final')}
                  className="mr-2 text-indigo-600 focus:ring-indigo-500" 
                />
                <span className="text-sm font-medium text-slate-800 dark:text-slate-200">Semester Final</span>
              </label>
            </div>
          </div>

          {/* Image Upload & Page Management Section */}
          <div className="p-4 bg-slate-50 dark:bg-slate-900/40 rounded-2xl border border-slate-200/60 dark:border-slate-800/60 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1">
                  <Zap className="w-3.5 h-3.5 text-indigo-500 fill-indigo-500" />
                  <span>Question Paper Images *</span>
                </h3>
                <p className="text-[10px] text-slate-500">Upload single or multiple pages for this question paper</p>
              </div>
              {imageUrls.length > 0 && (
                <span className="px-2.5 py-1 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 text-xs font-extrabold rounded-full">
                  {imageUrls.length} {imageUrls.length === 1 ? 'Page' : 'Pages'}
                </span>
              )}
            </div>

            {/* Hidden File Input for trigger button */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/*"
              onChange={handleFileChange}
              disabled={isUploadingFiles}
              className="hidden"
            />

            {/* Drag & Drop File Upload Area */}
            <div
              onDragEnter={handleDrag}
              onDragOver={handleDrag}
              onDragLeave={handleDrag}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`relative border-2 border-dashed rounded-xl p-6 text-center transition-all cursor-pointer ${
                dragActive 
                  ? 'border-indigo-500 bg-indigo-50/20 dark:bg-indigo-950/20' 
                  : 'border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-950/30 hover:border-indigo-400'
              } ${isUploadingFiles ? 'opacity-70 pointer-events-none' : ''}`}
            >
              <div className="flex flex-col items-center justify-center gap-2">
                {isUploadingFiles ? (
                  <>
                    <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{uploadStatusText}</p>
                    <p className="text-[11px] text-slate-400">Please wait while files are being uploaded...</p>
                  </>
                ) : (
                  <>
                    <div className="p-3 bg-indigo-500/10 rounded-xl text-indigo-600 dark:text-indigo-400 flex justify-center">
                      <Upload className="w-6 h-6" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-200">
                        Drag & drop question page images here
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        or <span className="text-indigo-600 dark:text-indigo-400 font-bold underline">browse files</span> (select one or multiple images)
                      </p>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Uploaded Question Paper Pages Preview Grid */}
            {imageUrls.length > 0 && (
              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    Uploaded Page Previews
                  </label>
                  <span className="text-[10px] text-slate-500">
                    {imageUrls.length > 1
                      ? 'Drag on desktop or tap ↑ ↓ to rearrange pages'
                      : 'Verify image visibility before saving'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {imageUrls.map((url, index) => {
                    const isDragged = draggedPageIndex === index;
                    const isDragTarget =
                      dragOverPageIndex === index &&
                      draggedPageIndex !== null &&
                      draggedPageIndex !== index;
                    return (
                    <div 
                      key={`${url}_${index}`}
                      draggable={imageUrls.length > 1}
                      onDragStart={(e) => {
                        setDraggedPageIndex(index);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(index));
                      }}
                      onDragOver={(e) => {
                        if (draggedPageIndex === null) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverPageIndex !== index) {
                          setDragOverPageIndex(index);
                        }
                      }}
                      onDragLeave={() => {
                        if (dragOverPageIndex === index) {
                          setDragOverPageIndex(null);
                        }
                      }}
                      onDrop={(e) => {
                        if (draggedPageIndex === null) return;
                        e.preventDefault();
                        e.stopPropagation();
                        handleReorderPage(draggedPageIndex, index);
                        setDraggedPageIndex(null);
                        setDragOverPageIndex(null);
                      }}
                      onDragEnd={() => {
                        setDraggedPageIndex(null);
                        setDragOverPageIndex(null);
                      }}
                      className={`group relative bg-white dark:bg-slate-950 border rounded-xl p-3 shadow-sm flex flex-col justify-between space-y-2.5 transition-all ${
                        isDragged
                          ? 'opacity-50 border-indigo-400 scale-[0.98]'
                          : isDragTarget
                          ? 'border-indigo-500 ring-2 ring-indigo-500/40 bg-indigo-50/30 dark:bg-indigo-950/20'
                          : 'border-slate-200/80 dark:border-slate-800/80 hover:border-indigo-500/50'
                      }`}
                    >
                      {/* Header: Page Badge, Reorder Controls & Delete */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {imageUrls.length > 1 && (
                            <span
                              className="hidden sm:inline-flex p-0.5 text-slate-400 hover:text-indigo-500 cursor-grab active:cursor-grabbing shrink-0"
                              title="Drag to reorder"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 text-[10px] font-extrabold uppercase tracking-wider rounded-md shrink-0">
                            Page {index + 1}
                          </span>

                          {imageUrls.length > 1 && (
                            <div className="flex items-center gap-0.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReorderPage(index, index - 1);
                                }}
                                disabled={index === 0}
                                className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                title="Move Earlier"
                                aria-label={`Move Page ${index + 1} earlier`}
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleReorderPage(index, index + 1);
                                }}
                                disabled={index === imageUrls.length - 1}
                                className="p-1 rounded text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800 disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer transition-colors"
                                title="Move Later"
                                aria-label={`Move Page ${index + 1} later`}
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removedPages.current.push({ url: imageUrls[index], deleteUrl: deleteUrls[index] });
                            const next = [...imageUrls];
                            next.splice(index, 1);
                            setImageUrls(next);
                            const nextDelete = [...deleteUrls];
                            if (index < nextDelete.length) {
                              nextDelete.splice(index, 1);
                              setDeleteUrls(nextDelete);
                            }
                          }}
                          className="p-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 rounded-lg transition-colors cursor-pointer"
                          title="Remove this page when changes are saved"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* High-Res Thumbnail Preview */}
                      <div className="relative h-44 bg-slate-900 rounded-lg overflow-hidden border border-slate-800 flex items-center justify-center p-1">
                        <img 
                          src={formatImageUrl(url)} 
                          alt={`Page ${index + 1} Preview`} 
                          className="w-full h-full object-contain rounded"
                          referrerPolicy="no-referrer"
                          onError={(e) => handleImageError(e, `Page ${index + 1}`)}
                        />
                      </div>
                    </div>
                  );
                  })}
                </div>

                {/* Button to Add One More Image Page */}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingFiles}
                  className="w-full py-3 bg-white dark:bg-slate-950 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/20 text-indigo-600 dark:text-indigo-400 border-2 border-dashed border-indigo-300 dark:border-indigo-800/60 text-xs font-bold rounded-xl flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer mt-2"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add One More Image Page</span>
                </button>
              </div>
            )}
          </div>

          {/* Course Metadata */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Course Code (Optional)</label>
              <input
                type="text"
                placeholder="e.g. CSE 112"
                value={courseCode}
                onChange={(e) => setCourseCode(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Course Name *</label>
              <input
                type="text"
                placeholder="e.g. Structured Programming"
                value={courseName}
                onChange={(e) => setCourseName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                required
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Teacher Name (Optional)</label>
              <input
                type="text"
                placeholder="e.g. Prof. Dr. M. R. Rahman"
                value={teacher}
                onChange={(e) => setTeacher(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>

          {/* Optional PDF URL */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">PDF Document URL (Optional)</label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <FileText className="w-4 h-4" />
              </div>
              <input
                type="url"
                placeholder="https://github.com/.../question.pdf"
                value={pdfUrl}
                onChange={(e) => setPdfUrl(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>
        </form>

        {/* Footer */}
        <div className="p-5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-3 bg-slate-50/50 dark:bg-slate-900/20">
          <button
            type="button"
            disabled={isSubmitting || isUploadingFiles}
            onClick={onClose}
            className="px-4 py-2 border border-slate-200 dark:border-slate-800 rounded-xl text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 text-sm font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitting || isUploadingFiles}
            className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-sm font-semibold shadow-md shadow-indigo-600/15 flex items-center gap-1.5 transition-all"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Saving...
              </>
            ) : isUploadingFiles ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Uploading...
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                Save Changes
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
