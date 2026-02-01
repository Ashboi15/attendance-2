from flask import Blueprint, request, jsonify
from pymongo import MongoClient
from flask_bcrypt import Bcrypt
import jwt
import datetime
import os
from dotenv import load_dotenv

load_dotenv()

teacher_bp = Blueprint(
    "teacher_bp",
    __name__,
    url_prefix="/api/teacher"
)

bcrypt = Bcrypt()

# MongoDB (Teacher DB)
try:
    mongo_uri = os.getenv("AUTH_MONGO_URI")
    print(f"Connecting to teacher DB: {mongo_uri}")
    client = MongoClient(mongo_uri)
    # Test connection
    client.admin.command('ping')
    print("Teacher DB connection successful")
    db = client["TeacherAuthDB"]
    teachers = db["teachers"]
    
    # AuthDB for profiles and timetables
    db_auth = client["AuthDB"]
    profiles = db_auth["teachers_profiles"]
    timetables = db_auth["teachers_timetables"]
except Exception as e:
    print(f"Teacher DB connection failed: {e}")
    # Fallback or re-raise
    raise e

JWT_SECRET = os.getenv("JWT_SECRET_KEY")


# --------------------------------------------------
# TEACHER REGISTRATION
# --------------------------------------------------
@teacher_bp.route("/register", methods=["POST"])
def register_teacher():
    data = request.json

    name = data.get("name")
    email = data.get("email")
    password = data.get("password")
    facultyId = data.get("facultyId")

    missing_fields = [field for field in ["name", "email", "password", "facultyId"] if not data.get(field)]
    if missing_fields:
        print(f"Registration failed: Missing fields {missing_fields}")
        return jsonify({"error": f"Missing required fields: {', '.join(missing_fields)}"}), 400

    if teachers.find_one({"email": email}):
        return jsonify({"error": "Teacher already registered"}), 409

    hashed_password = bcrypt.generate_password_hash(password).decode("utf-8")

    result = teachers.insert_one({
        "name": name,
        "email": email,
        "password": hashed_password,
        "facultyId": facultyId,
        "createdAt": datetime.datetime.utcnow()
    })

    print(f"Teacher registered with ID: {result.inserted_id}")
    return jsonify({"message": "Teacher registered successfully"}), 201


# --------------------------------------------------
# TEACHER LOGIN (JWT)
# --------------------------------------------------
@teacher_bp.route("/login", methods=["POST"])
def login_teacher():
    data = request.json

    email = data.get("email")
    password = data.get("password")

    teacher = teachers.find_one({"email": email})
    if not teacher:
        return jsonify({"error": "Invalid email or password"}), 401

    if not bcrypt.check_password_hash(teacher["password"], password):
        return jsonify({"error": "Invalid email or password"}), 401

    token = jwt.encode({
        "teacher_id": str(teacher["_id"]),
        "email": teacher["email"],
        "exp": datetime.datetime.utcnow() + datetime.timedelta(hours=8)
    }, JWT_SECRET, algorithm="HS256")

    return jsonify({
        "message": "Login successful",
        "token": token,
        "teacher": {
            "name": teacher["name"],
            "email": teacher["email"],
            "facultyId": teacher.get("facultyId")
        }
    }), 200


# --------------------------------------------------
# TEACHER DASHBOARD DATA
# --------------------------------------------------
@teacher_bp.route("/dashboard-data/<faculty_id>", methods=["GET"])
def get_dashboard_data(faculty_id):
    try:
        # Fetch profile
        profile = profiles.find_one({"facultyId": faculty_id})
        if profile:
            profile["_id"] = str(profile["_id"])
        
        # Fetch timetable
        timetable = timetables.find_one({"facultyId": faculty_id})
        if timetable:
            timetable["_id"] = str(timetable["_id"])
            
        return jsonify({
            "profile": profile,
            "timetable": timetable
        }), 200
    except Exception as e:
        print(f"Error fetching dashboard data: {e}")
        return jsonify({"error": str(e)}), 500
