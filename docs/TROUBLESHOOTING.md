# Troubleshooting

- **`setup.bat` cannot find Python 3.12:** Install Python 3.12 from python.org and ensure it is on `PATH`, or update `PY_CMD` inside `setup.bat`.
- **Backend fails to start on port 8000:** Check if another process uses port 8000 (`netstat -ano | findstr :8000`) and stop it or run `uvicorn app.main:app --port 8001`.
- **Frontend API requests return 500 or network error:** Ensure the backend terminal launched by `run.bat` is still running at `http://127.0.0.1:8000/health`.
- **3D view renders slowly on older integrated GPUs:** Switch to the **Top** camera preset or use the 2D floorplan matrix on `/warehouse/layout`.
- **Reset local dataset:** Delete `data\stowrithm.db` and restart the backend — `seed_database()` rebuilds the clean planning dataset automatically.
