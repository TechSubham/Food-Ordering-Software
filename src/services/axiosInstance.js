import axios from "axios";
import { auth } from "@/firebase/firebase";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL?.trim() || (import.meta.env.DEV ? "/api" : undefined),
  timeout: 50000,
});

api.interceptors.request.use(async (config) => {
  if (!config.baseURL) {
    throw new axios.AxiosError("Set VITE_API_BASE_URL to the EasyEats backend URL.", "ERR_API_URL_MISSING");
  }
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export default api;
