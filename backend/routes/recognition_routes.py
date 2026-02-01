import cv2
import numpy as np
import os
from flask import Blueprint, request, jsonify
from numpy.linalg import norm
from dotenv import load_dotenv
from pymongo import MongoClient
import insightface

# ---------------- Blueprint ----------------
recognition_bp = Blueprint("recognition_bp", __name__, url_prefix="/api/recognition")

# ---------------- ENV ----------------
load_dotenv()
MONGO_URI = os.getenv("MONGO_URI")
ARC_THRESHOLD = 0.38
CTX_ID = -1

# ---------------- DB ----------------
client = MongoClient(MONGO_URI)
db = client["AttendanceDB"]
students_col = db["students"]

# ---------------- MODEL ----------------
# Re-initializing model here might be expensive if not shared, 
# but for safety/isolation we do it. Ideally model should be a singleton in app.py
model = insightface.app.FaceAnalysis(name="buffalo_l")
model.prepare(ctx_id=CTX_ID, det_size=(640, 640))

# ---------------- LOAD STUDENTS ----------------
# In production, this should be cached or loaded once globally
names = []      # List of names
rolls = []      # List of roll numbers
encodings = []  # Numpy array of shape (N, 512)

def load_encodings():
    global names, rolls, encodings
    temp_names, temp_rolls, temp_encodings = [], [], []
    for doc in students_col.find({"model": "arcface"}):
        temp_names.append(doc["name"])
        temp_rolls.append(str(doc["rollNo"]))
        # Assuming finding includes standard 512d embeddings
        emb = np.array(doc["face_encoding"], dtype=float)
        # Normalize immediately upon loading
        emb = emb / norm(emb)
        temp_encodings.append(emb)
    
    names = temp_names
    rolls = temp_rolls
    if temp_encodings:
        encodings = np.stack(temp_encodings) # Shape (N, 512)
    else:
        encodings = np.empty((0, 512))

load_encodings() # Load on startup

@recognition_bp.route("/frame", methods=["POST"])
def recognize_frame():
    if 'image' not in request.files:
        return jsonify({"error": "No image provided"}), 400

    file = request.files['image']
    img_bytes = file.read()
    np_img = np.frombuffer(img_bytes, np.uint8)
    frame = cv2.imdecode(np_img, cv2.IMREAD_COLOR)

    if frame is None:
        return jsonify({"error": "Invalid image"}), 400

    # Refresh encodings if empty (or could add a refresh endpoint)
    # Using 'encodings.shape[0]' to check if empty
    if encodings.shape[0] == 0:
        load_encodings()

    faces = model.get(frame)
    results = []

    # If no faces found, return empty
    if not faces:
        return jsonify({"matches": []}), 200

    # If no known encodings, we can't match, but we can return faces with "Unknown"
    if encodings.shape[0] == 0:
        return jsonify({"matches": []}), 200

    # Vectorize Query Embeddings
    # Insightface returns list of Face objects.
    # We want to match all detected faces against all known faces in one go (or loop over detected faces)
    # Since N_detected is usually small (1-50) and N_known can be large (1000+),
    # We can do matrix mult: (N_detected, 512) @ (512, N_known) = (N_detected, N_known) cosine similarities
    
    query_embs = []
    face_objects = []

    for face in faces:
        emb = face.embedding
        emb = emb / norm(emb) # Normalize query
        query_embs.append(emb)
        face_objects.append(face)

    if not query_embs:
        return jsonify({"matches": []}), 200

    query_matrix = np.stack(query_embs) # Shape (M, 512)
    known_matrix = encodings.T          # Shape (512, N)

    # Similarity Matrix (M, N)
    sim_matrix = np.dot(query_matrix, known_matrix)

    # For each detected face, find best match
    for i in range(len(face_objects)):
        # sim_matrix[i] is an array of similarities for the i-th detected face against all knowns
        sims = sim_matrix[i]
        best_idx = np.argmax(sims)
        max_sim = sims[best_idx]

        if max_sim >= ARC_THRESHOLD:
            # Match found
            bbox = face_objects[i].bbox.astype(int).tolist()
            results.append({
                "name": names[best_idx],
                "roll": rolls[best_idx],
                "bbox": bbox,
                "confidence": float(max_sim)
            })

    return jsonify({"matches": results}), 200
