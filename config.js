// API Configuration
// Set your API key via environment variable or replace the placeholder below.
// For Vite/Vue CLI projects, create a .env file with:
//   VITE_API_KEY=your_api_key_here
//   VITE_BASE_URL=https://api.deepseek.com/v1

export const API_KEY = import.meta.env.VITE_API_KEY || 'YOUR_API_KEY_HERE';
export const BASE_URL = import.meta.env.VITE_BASE_URL || 'https://api.deepseek.com/v1';
export const BACKUP_API_KEY = import.meta.env.VITE_BACKUP_API_KEY || API_KEY;
export const MODEL = import.meta.env.VITE_MODEL || 'deepseek-chat';
export const API_TIMEOUT = parseInt(import.meta.env.VITE_API_TIMEOUT) || 60000; // 60s timeout

if (import.meta.env.DEV && API_KEY === 'YOUR_API_KEY_HERE') {
  console.warn('Warning: API_KEY is not set. Please configure your .env file.');
}
