import express from 'express';
import {
  register,
  login,
  logout,
  verifyEmail,
  sendVerifyOtp,
  isAuthenticated,
  sendResetOtp,
  verifyResetOtp,
  resetPassword,
  updateProfile,
  deleteAccount,
  removeProfilePicture,
  syncAfterGoogleLogin,
} from '../controllers/authController.js';
import {
  googleAuth,
  googleCallback,
  googleAuthSuccess
} from '../controllers/googleAuthController.js';
import userAuth from '../middleware/userAuth.js';
import upload from '../middleware/multer.js';

const router = express.Router();

// Google OAuth routes
router.get('/google', googleAuth);
router.get('/google/callback', googleCallback);
router.get('/google/success', userAuth, googleAuthSuccess);
router.post('/google-sync', userAuth, syncAfterGoogleLogin);

// Test route for Google auth setup
router.get('/test-google', (req, res) => {
  res.json({ 
    success: true, 
    message: 'Google auth test endpoint working',
    callbackURL: process.env.NODE_ENV === 'production' 
      ? 'https://api.vibechecking.shop/api/auth/google/callback'
      : 'http://localhost:4000/api/auth/google/callback',
    environment: process.env.NODE_ENV || 'development',
    googleClientId: process.env.GOOGLE_CLIENT_ID ? 'Set' : 'Not Set'
  });
});

// Existing routes
router.post('/register', register);
router.post('/login', login);
router.post('/logout', logout);
router.post('/send-verify-otp', sendVerifyOtp);
router.post('/verify-email', verifyEmail);
router.get('/is-auth', userAuth, isAuthenticated);
router.post('/send-reset-otp', sendResetOtp);
router.post('/verify-reset-otp', verifyResetOtp);
router.post('/reset-password', resetPassword);
router.put('/update-profile', userAuth, upload.single('file'), updateProfile);
router.delete('/delete-account', userAuth, deleteAccount);
router.delete('/remove-profile-picture', userAuth, removeProfilePicture);

export default router;
