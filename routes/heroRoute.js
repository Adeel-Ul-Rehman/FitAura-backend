import express from 'express';
import {
  getHeroImages
} from '../controllers/heroController.js';

const router = express.Router();

// Public routes
router.get('/images', getHeroImages);

export default router;