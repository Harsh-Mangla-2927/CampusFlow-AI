const multer = require('multer');
const path = require('path');
const fs = require('fs');

const uploadDir = path.join(__dirname, '..', 'uploads', 'avatars');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    const rawExt = path.extname(file.originalname).toLowerCase();
    const validExts = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = validExts.includes(rawExt) ? rawExt : '.jpg';
    const userId = req.user ? req.user._id.toString() : 'guest';
    const filename = `avatar-${userId}-${Date.now()}${ext}`;
    cb(null, filename);
  },
});

const fileFilter = (req, file, cb) => {
  const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
  const ext = path.extname(file.originalname).toLowerCase();
  const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp'];

  if (allowedMimeTypes.includes(file.mimetype) && allowedExtensions.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid image format. Supported formats are JPEG, PNG, and WebP.'), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 3 * 1024 * 1024, // 3MB limit
  },
}).single('photo');

const uploadPhotoMiddleware = (req, res, next) => {
  upload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'Image size cannot exceed 3MB. Please choose a smaller file.',
        });
      }
      return res.status(400).json({
        success: false,
        message: `Upload error: ${err.message}`,
      });
    } else if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || 'Failed to process uploaded image.',
      });
    }
    next();
  });
};

const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024; // 15MB
const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/x-png',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/webp',
  'image/heic',
  'image/heif',
]);
const ALLOWED_DOCUMENT_EXTS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.heic', '.heif']);

function normalizeDocumentMimeType(rawMime, originalName = '') {
  const mime = String(rawMime || '').trim().toLowerCase();
  const ext = path.extname(originalName || '').toLowerCase();

  if (mime === 'image/jpg' || mime === 'image/pjpeg') return 'image/jpeg';
  if (mime === 'image/x-png') return 'image/png';
  if (
    mime === 'application/pdf' ||
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    mime === 'image/heic' ||
    mime === 'image/heif'
  ) {
    return mime;
  }
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.heic') return 'image/heic';
  if (ext === '.heif') return 'image/heif';
  return mime;
}

const documentFilter = (req, file, cb) => {
  const rawMime = String(file.mimetype || '').trim().toLowerCase();
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mimeAllowed = ALLOWED_DOCUMENT_MIMES.has(rawMime);
  const octetFallback = (rawMime === 'application/octet-stream' || !rawMime) && ALLOWED_DOCUMENT_EXTS.has(ext);

  if ((mimeAllowed && (!ext || ALLOWED_DOCUMENT_EXTS.has(ext))) || octetFallback) {
    file.mimetype = normalizeDocumentMimeType(rawMime, file.originalname);
    cb(null, true);
  } else {
    cb(new Error('Unsupported file format. Upload a PDF or image (PNG, JPG, WEBP, HEIC).'), false);
  }
};

const uploadDocument = multer({
  storage: multer.memoryStorage(),
  fileFilter: documentFilter,
  limits: {
    fileSize: MAX_DOCUMENT_BYTES,
    files: 1,
  },
}).any();

const uploadDocumentMiddleware = (req, res, next) => {
  uploadDocument(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'Document size cannot exceed 15MB. Please choose a smaller file.',
        });
      }
      return res.status(400).json({
        success: false,
        message: `Upload error: ${err.message}`,
      });
    }
    if (err) {
      return res.status(400).json({
        success: false,
        message: err.message || 'Failed to process uploaded document.',
      });
    }

    const uploadedFile = req.file || (Array.isArray(req.files) ? req.files[0] : null);
    if (!uploadedFile) {
      return res.status(400).json({
        success: false,
        message: 'Please attach a PDF, PNG, JPG, or WEBP file to parse.',
      });
    }

    uploadedFile.mimetype = normalizeDocumentMimeType(uploadedFile.mimetype, uploadedFile.originalname);
    req.file = uploadedFile;
    next();
  });
};

module.exports = { uploadPhotoMiddleware, uploadDocumentMiddleware, normalizeDocumentMimeType, uploadDir };
