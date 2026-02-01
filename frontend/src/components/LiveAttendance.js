import React, { useState, useRef, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import Webcam from 'react-webcam';
import * as faceapi from 'face-api.js';
import { recognizeFrame, storeExcel, getStudentsBySection, submitManualOverride } from '../services/api';
import { useTheme } from '../context/ThemeContext';
import ManualOverrideModal from './ManualOverrideModal';

const LiveAttendance = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { theme } = useTheme();
  const className = location.state?.className || 'Unknown Class';
  const section = location.state?.section || '';

  // State
  const [allStudents, setAllStudents] = useState([]);
  const [attendees, setAttendees] = useState([]);
  const [recognizedFace, setRecognizedFace] = useState(null);
  const [isScanning, setIsScanning] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [activeTab, setActiveTab] = useState('present');

  // Save Modal State
  const [showModal, setShowModal] = useState(false);
  const [saveData, setSaveData] = useState({
    filename: '',
    course: '',
    hour: '',
    type: 'Lecture'
  });

  // Manual Override State
  const [showManualOverrideModal, setShowManualOverrideModal] = useState(false);
  const [isSubmittingOverride, setIsSubmittingOverride] = useState(false);
  const [manuallyMarkedStudents, setManuallyMarkedStudents] = useState([]);

  // Refs
  const webcamRef = useRef(null);
  const canvasRef = useRef(null);
  const fileInputRef = useRef(null);

  // Load Models
  useEffect(() => {
    const loadModels = async () => {
      const MODEL_URL = process.env.PUBLIC_URL + '/models';
      try {
        await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
        console.log("FaceAPI models loaded");
      } catch (e) {
        console.error("Error loading models:", e);
      }
    };
    loadModels();
  }, []);

  // Fetch Section Students
  useEffect(() => {
    const fetchStudents = async () => {
      if (section) {
        try {
          const response = await getStudentsBySection(section);
          setAllStudents(response.data);
        } catch (err) {
          console.error("Error fetching students:", err);
        }
      }
    };
    fetchStudents();
  }, [section]);

  // UI Loop (Box Drawing)
  useEffect(() => {
    let interval;
    if (isScanning) {
      interval = setInterval(async () => {
        if (webcamRef.current && webcamRef.current.video && webcamRef.current.video.readyState === 4 && canvasRef.current) {
          const video = webcamRef.current.video;
          const displaySize = { width: video.videoWidth, height: video.videoHeight };
          if (!canvasRef.current) return;
          faceapi.matchDimensions(canvasRef.current, displaySize);

          try {
            const detections = await faceapi.detectAllFaces(video, new faceapi.TinyFaceDetectorOptions());
            if (!canvasRef.current) return;
            const resizedDetections = faceapi.resizeResults(detections, displaySize);
            const ctx = canvasRef.current.getContext('2d');
            if (ctx) {
              ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
              resizedDetections.forEach(detection => {
                const { x, y, width, height } = detection.box;
                let color = '#2563eb';
                let label = '';
                if (recognizedFace && recognizedFace.bbox) {
                  color = '#059669';
                  label = `${recognizedFace.name} (${recognizedFace.roll})`;
                }
                ctx.strokeStyle = color;
                ctx.lineWidth = 2;
                ctx.strokeRect(x, y, width, height);
                if (label) {
                  ctx.fillStyle = color;
                  ctx.fillRect(x, y - 24, width, 24);
                  ctx.fillStyle = '#ffffff';
                  ctx.font = '14px Inter, sans-serif';
                  ctx.fillText(label, x + 6, y - 7);
                }
              });
            }
          } catch (err) { }
        }
      }, 100);
    }
    return () => clearInterval(interval);
  }, [isScanning, recognizedFace]);

  // Upload Logic
  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files);
    if (files.length === 0) return;

    setProcessing(true);
    let totalRecognized = 0;
    let newStudentsCount = 0;

    try {
      for (const file of files) {
        const formData = new FormData();
        formData.append('image', file);

        try {
          const response = await recognizeFrame(formData);
          const matches = response.data.matches;

          if (matches && matches.length > 0) {
            totalRecognized += matches.length;
            setAttendees(prev => {
              const newAttendees = [...prev];
              matches.forEach(match => {
                if (!newAttendees.find(a => a.roll === match.roll)) {
                  newAttendees.push({
                    sNo: newAttendees.length + 1,
                    roll: match.roll,
                    name: match.name,
                    img: 'uploaded.jpg'
                  });
                  newStudentsCount++;
                }
              });
              return newAttendees.sort((a, b) => a.roll.localeCompare(b.roll));
            });
          }
        } catch (err) {
          console.error(`Error processing file ${file.name}:`, err);
        }
      }

      if (totalRecognized > 0) {
        alert(`Scan complete! Recognized ${totalRecognized} faces (${newStudentsCount} new).`);
      } else {
        alert("No faces recognized in the uploaded photos.");
      }

    } catch (err) {
      console.error(err);
      alert("Error processing images.");
    } finally {
      setProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Recognition Loop
  useEffect(() => {
    let scanInterval;
    if (isScanning) {
      scanInterval = setInterval(async () => {
        if (!processing && webcamRef.current) {
          setProcessing(true);
          const imageSrc = webcamRef.current.getScreenshot();
          if (imageSrc) {
            const res = await fetch(imageSrc);
            const blob = await res.blob();
            const data = new FormData();
            data.append('image', blob);
            try {
              const response = await recognizeFrame(data);
              const matches = response.data.matches;
              if (matches && matches.length > 0) {
                const match = matches[0];
                setRecognizedFace(match);
                setAttendees(prev => {
                  if (!prev.find(a => a.roll === match.roll)) {
                    return [...prev, { sNo: prev.length + 1, roll: match.roll, name: match.name, img: 'captured.jpg' }];
                  }
                  return prev;
                });
                setTimeout(() => setRecognizedFace(null), 3000);
              }
            } catch (err) { console.error(err); }
          }
          setProcessing(false);
        }
      }, 800);
    }
    return () => clearInterval(scanInterval);
  }, [isScanning, processing]);

  // Save Logic
  const handleSaveClick = () => {
    if (attendees.length === 0) {
      alert("No attendees to save!");
      return;
    }
    setShowModal(true);
  };

  const generateCSV = () => {
    let csvContent = "S.No,Roll No,Name,Time\n";
    attendees.forEach(student => {
      const time = new Date().toLocaleTimeString();
      csvContent += `${student.sNo},${student.roll},${student.name},${time}\n`;
    });
    return new Blob([csvContent], { type: 'text/csv' });
  };

  const handleConfirmSave = async (e) => {
    e.preventDefault();
    if (!saveData.filename) {
      alert("Please enter a filename");
      return;
    }

    let finalFilename = saveData.filename;
    if (!finalFilename.endsWith('.csv') && !finalFilename.endsWith('.xlsx')) {
      finalFilename += '.csv';
    }

    const fileBlob = generateCSV();
    const formData = new FormData();
    formData.append('file', fileBlob, finalFilename);
    formData.append('course', saveData.course);
    formData.append('class', className);
    formData.append('hour', saveData.hour);
    formData.append('type', saveData.type);

    try {
      await storeExcel(formData);
      alert("Attendance Saved Successfully!");
      setShowModal(false);
      setSaveData({ filename: '', course: '', hour: '', type: 'Lecture' });
    } catch (err) {
      console.error(err);
      alert("Failed to save attendance.");
    }
  };

  // Manual Override Handler
  const handleManualOverrideSubmit = async ({ students, reason }) => {
    setIsSubmittingOverride(true);
    try {
      const facultyId = localStorage.getItem('facultyId');
      const facultyName = localStorage.getItem('teacherName');

      await submitManualOverride({
        students: students.map(s => ({ rollNo: s.rollNo, name: s.name })),
        reason,
        facultyId,
        facultyName,
        subject: saveData.course || className,
        period: saveData.hour || '1',
        className,
        date: new Date().toISOString().split('T')[0]
      });

      // Add to attendees with manual flag
      const newAttendees = [...attendees];
      students.forEach(student => {
        if (!newAttendees.find(a => a.roll === student.rollNo)) {
          newAttendees.push({
            sNo: newAttendees.length + 1,
            roll: student.rollNo,
            name: student.name,
            img: 'manual_override',
            isManualOverride: true,
            manualOverrideReason: reason
          });
        }
      });
      setAttendees(newAttendees.sort((a, b) => a.roll.localeCompare(b.roll)));

      // Track manually marked students
      setManuallyMarkedStudents(prev => [...prev, ...students.map(s => s.rollNo)]);

      setShowManualOverrideModal(false);
      alert(`Successfully marked ${students.length} student(s) as present via manual override.`);
    } catch (err) {
      console.error('Manual override failed:', err);
      alert('Failed to submit manual override. Please try again.');
    } finally {
      setIsSubmittingOverride(false);
    }
  };

  const absentStudents = allStudents.filter(s => !attendees.find(a => a.roll === s.rollNo));

  return (
    <div style={{ background: 'var(--bg-primary)', minHeight: '100vh', display: 'flex', flexDirection: 'column', transition: 'background var(--transition-theme)' }}>
      {/* Header */}
      <header style={{
        background: 'var(--bg-card)',
        borderBottom: '1px solid var(--border-color)',
        padding: '1rem 2rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center'
      }}>
        <div>
          <h1 style={{
            fontSize: '1.25rem',
            fontWeight: '600',
            color: 'var(--text-primary)',
            margin: 0
          }}>
            Live Attendance
          </h1>
          <p style={{
            fontSize: '0.875rem',
            color: 'var(--text-muted)',
            margin: 0
          }}>
            Class: {className}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            onClick={handleSaveClick}
            style={{
              background: 'var(--primary-color)',
              color: 'white',
              border: 'none',
              padding: '0.5rem 1rem',
              borderRadius: 'var(--radius-md)',
              fontSize: '0.875rem',
              fontWeight: '500',
              cursor: 'pointer'
            }}
          >
            Save Report
          </button>
          <button
            onClick={() => navigate('/dashboard')}
            style={{
              background: 'var(--bg-hover)',
              border: '1px solid var(--border-color)',
              padding: '0.5rem 1rem',
              borderRadius: 'var(--radius-md)',
              fontSize: '0.875rem',
              color: 'var(--text-secondary)',
              cursor: 'pointer'
            }}
          >
            ← Dashboard
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div style={{
        display: 'flex',
        height: 'calc(100vh - 76px)', // Exact height minus header
        overflow: 'hidden',
        background: 'var(--bg-primary)',
        transition: 'background var(--transition-theme)'
      }}>
        {/* Left: Student List */}
        <div style={{
          width: '50%',
          borderRight: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-card)',
          transition: 'background var(--transition-theme)'
        }}>
          {/* Table Header */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '60px 1fr 1fr 80px',
            padding: '0.75rem 1rem',
            background: 'var(--bg-hover)',
            borderBottom: '1px solid var(--border-color)',
            fontSize: '0.75rem',
            fontWeight: '600',
            color: 'var(--text-muted)',
            textTransform: 'uppercase'
          }}>
            <div>S.No</div>
            <div>Roll No</div>
            <div>Name</div>
            <div style={{ textAlign: 'center' }}>Status</div>
          </div>

          {/* Table Rows */}
          <div style={{ flex: 1, overflowY: 'auto' }}>
            {allStudents.length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                No students enrolled in this section.
              </div>
            ) : (
              allStudents.map((student, idx) => {
                const isPresent = attendees.find(a => a.roll === student.rollNo);
                return (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '60px 1fr 1fr 80px',
                      padding: '0.75rem 1rem',
                      borderBottom: '1px solid var(--border-color)',
                      alignItems: 'center',
                      background: isPresent
                        ? 'rgba(16, 185, 129, 0.15)'
                        : (idx % 2 === 0 ? 'var(--bg-card)' : 'var(--bg-hover)')
                    }}
                  >
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.813rem', opacity: 0.8 }}>{idx + 1}</div>
                    <div style={{
                      fontFamily: 'monospace',
                      fontSize: '0.875rem',
                      color: 'var(--text-primary)',
                      fontWeight: '700', // Increased to 700 for maximum visibility
                      letterSpacing: '0.05em'
                    }}>{student.rollNo}</div>
                    <div style={{
                      fontSize: '0.875rem',
                      color: 'var(--text-primary)',
                      fontWeight: '600'
                    }}>{student.name}</div>
                    <div style={{ textAlign: 'center' }}>
                      {isPresent ? (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.375rem',
                          padding: '0.25rem 0.625rem',
                          background: 'rgba(16, 185, 129, 0.15)',
                          color: 'var(--success-color)',
                          borderRadius: 'var(--radius-sm)',
                          fontSize: '0.75rem',
                          fontWeight: '700',
                          border: '1px solid rgba(16, 185, 129, 0.2)'
                        }}>
                          <span style={{ width: '6px', height: '6px', background: 'var(--success-color)', borderRadius: '50%' }}></span>
                          Present
                        </span>
                      ) : (
                        <span style={{
                          display: 'inline-block',
                          width: '8px',
                          height: '8px',
                          background: 'var(--bg-muted)',
                          borderRadius: '50%'
                        }} />
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Scanner */}
        <div style={{
          width: '50%',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--bg-secondary)',
          transition: 'background var(--transition-theme)',
          position: 'relative'
        }}>
          {/* Camera Area */}
          <div style={{
            flex: '1 1 auto',
            minHeight: '300px',
            background: '#0a0f1c',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            margin: '1rem',
            marginBottom: '0.5rem',
            borderRadius: 'var(--radius-xl)',
            overflow: 'hidden',
            border: '1px solid var(--border-color)',
            boxShadow: 'var(--shadow-lg)',
            transition: 'all 0.3s ease'
          }}>
            {isScanning ? (
              <div style={{
                width: '100%',
                height: '100%',
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#000',
                padding: '1rem'
              }}>
                <div style={{
                  position: 'relative',
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <Webcam
                    audio={false}
                    ref={webcamRef}
                    screenshotFormat="image/jpeg"
                    style={{
                      maxWidth: '100%',
                      maxHeight: '100%',
                      objectFit: 'contain',
                      borderRadius: 'var(--radius-md)',
                      boxShadow: '0 0 40px rgba(0,0,0,0.5)'
                    }}
                  />
                  <canvas ref={canvasRef} style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    maxWidth: '100%',
                    maxHeight: '100%',
                    objectFit: 'contain',
                    pointerEvents: 'none'
                  }} />

                  {/* Scanning Header Badge */}
                  <div style={{
                    position: 'absolute',
                    top: '1rem',
                    left: '1rem',
                    background: 'rgba(59, 130, 246, 0.8)',
                    backdropFilter: 'blur(8px)',
                    color: 'white',
                    padding: '0.25rem 0.75rem',
                    borderRadius: 'var(--radius-sm)',
                    fontSize: '0.75rem',
                    fontWeight: '700',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem',
                    zIndex: 20
                  }}>
                    <span style={{ width: '8px', height: '8px', background: 'white', borderRadius: '50%', animation: 'pulse 1.5s infinite' }}></span>
                    LIVE AI SCANNING
                  </div>

                  {/* Scanning Animation */}
                  <div style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height: '2px',
                    background: 'linear-gradient(90deg, transparent, #3b82f6, transparent)',
                    boxShadow: '0 0 20px #3b82f6',
                    animation: 'scan-line 3s ease-in-out infinite',
                    zIndex: 10
                  }} />
                </div>

                <button
                  onClick={() => setIsScanning(false)}
                  style={{
                    position: 'absolute',
                    bottom: '2rem',
                    background: 'rgba(239, 68, 68, 0.95)',
                    backdropFilter: 'blur(8px)',
                    color: 'white',
                    border: '1px solid rgba(255,255,255,0.2)',
                    padding: '0.875rem 2.5rem',
                    borderRadius: 'var(--radius-xl)',
                    fontSize: '0.875rem',
                    fontWeight: '800',
                    cursor: 'pointer',
                    zIndex: 30,
                    boxShadow: '0 8px 32px rgba(239, 68, 68, 0.3)',
                    transition: 'all 0.2s ease',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem'
                  }}
                  onMouseEnter={(e) => e.target.style.transform = 'translateY(-2px) scale(1.05)'}
                  onMouseLeave={(e) => e.target.style.transform = 'translateY(0) scale(1)'}
                >
                  <span style={{ fontSize: '1.2rem' }}>⏹</span> STOP SCANNING
                </button>
              </div>
            ) : (
              <div style={{
                textAlign: 'center',
                color: 'white',
                padding: '1.5rem 1rem',
                zIndex: 5,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                height: '100%'
              }}>
                <div style={{
                  width: '64px',
                  height: '64px',
                  background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.2), rgba(37, 99, 235, 0.1))',
                  border: '1px solid rgba(59, 130, 246, 0.3)',
                  borderRadius: '20px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: '1rem',
                  fontSize: '2rem',
                  boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
                  backdropFilter: 'blur(10px)'
                }}>
                  📸
                </div>
                <h2 style={{ margin: '0 0 0.25rem 0', fontWeight: '800', fontSize: '1.25rem', letterSpacing: '-0.02em', color: '#fff' }}>AI Scanner Ready</h2>
                <p style={{ color: 'rgba(255,255,255,0.6)', fontSize: '0.813rem', marginBottom: '1.25rem', maxWidth: '280px', lineHeight: '1.4' }}>
                  Choose a source to begin identifying students.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', width: '240px' }}>
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    ref={fileInputRef}
                    style={{ display: 'none' }}
                    onChange={handleFileUpload}
                  />
                  <button
                    onClick={() => setIsScanning(true)}
                    style={{
                      background: '#3b82f6',
                      border: 'none',
                      color: 'white',
                      padding: '0.875rem',
                      borderRadius: 'var(--radius-lg)',
                      fontSize: '0.938rem',
                      fontWeight: '700',
                      cursor: 'pointer',
                      boxShadow: '0 8px 20px rgba(59, 130, 246, 0.4)',
                      transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.5rem'
                    }}
                    onMouseEnter={(e) => e.target.style.background = '#2563eb'}
                    onMouseLeave={(e) => e.target.style.background = '#3b82f6'}
                  >
                    <span style={{ fontSize: '1rem' }}>▶</span> Start Camera
                  </button>
                  <button
                    onClick={() => fileInputRef.current.click()}
                    disabled={processing}
                    style={{
                      background: 'rgba(255,255,255,0.08)',
                      border: '1px solid rgba(255,255,255,0.15)',
                      color: 'white',
                      padding: '0.875rem',
                      borderRadius: 'var(--radius-lg)',
                      fontSize: '0.938rem',
                      fontWeight: '600',
                      cursor: processing ? 'wait' : 'pointer',
                      transition: 'all 0.2s ease',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '0.5rem'
                    }}
                  >
                    {processing ? 'Processing...' : '📁 Upload Photos'}
                  </button>
                </div>
              </div>
            )}

            <style>{`
              @keyframes scan-line {
                0%, 100% { top: 2%; opacity: 0.3; }
                50% { top: 98%; opacity: 1; }
              }
              @keyframes pulse {
                0% { opacity: 0.4; transform: scale(0.9); }
                50% { opacity: 1; transform: scale(1.1); }
                100% { opacity: 0.4; transform: scale(0.9); }
              }
            `}</style>
          </div>

          {/* Tabs */}
          <div style={{
            background: 'var(--bg-card)',
            borderTop: '1px solid var(--border-color)'
          }}>
            <div style={{
              display: 'flex',
              borderBottom: '1px solid var(--border-color)'
            }}>
              <button
                onClick={() => setActiveTab('present')}
                style={{
                  flex: 1,
                  padding: '0.875rem',
                  background: 'none',
                  border: 'none',
                  borderBottom: activeTab === 'present' ? '2px solid var(--success-color)' : '2px solid transparent',
                  color: activeTab === 'present' ? 'var(--success-color)' : 'var(--text-muted)',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                Present ({attendees.length})
              </button>
              <button
                onClick={() => setActiveTab('absent')}
                style={{
                  flex: 1,
                  padding: '0.875rem',
                  background: 'none',
                  border: 'none',
                  borderBottom: activeTab === 'absent' ? '2px solid var(--danger-color)' : '2px solid transparent',
                  color: activeTab === 'absent' ? 'var(--danger-color)' : 'var(--text-muted)',
                  fontWeight: '500',
                  cursor: 'pointer'
                }}
              >
                Absent ({absentStudents.length})
              </button>
            </div>

            <div style={{ flex: 1, minHeight: '180px', maxHeight: '240px', overflowY: 'auto', padding: '0.5rem' }}>
              {activeTab === 'present' ? (
                attendees.length === 0 ? (
                  <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.875rem' }}>
                    <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem', opacity: 0.5 }}>👥</div>
                    Waiting for detections...
                  </div>
                ) : (
                  [...attendees].sort((a, b) => a.roll.localeCompare(b.roll)).map((student, idx) => (
                    <div key={idx} style={{
                      padding: '0.75rem 1rem',
                      borderBottom: '1px solid var(--border-color)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: 'var(--bg-card)'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: '700', color: 'var(--success-color)', fontSize: '0.875rem' }}>{student.roll}</span>
                        <span style={{ color: 'var(--text-primary)', fontWeight: '500', fontSize: '0.875rem' }}>{student.name}</span>
                      </div>
                      <span style={{ color: 'var(--success-color)', fontSize: '0.75rem', fontWeight: '600' }}>✓ In View</span>
                    </div>
                  ))
                )
              ) : (
                absentStudents.length === 0 ? (
                  <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.875rem' }}>
                    <div style={{ fontSize: '1.5rem', marginBottom: '0.5rem' }}>✅</div>
                    Excellent! Class is full.
                  </div>
                ) : (
                  <>
                    {absentStudents.sort((a, b) => a.rollNo.localeCompare(b.rollNo)).map((student, idx) => (
                      <div key={idx} style={{
                        padding: '0.75rem 1rem',
                        borderBottom: '1px solid var(--border-color)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        background: 'var(--bg-card)'
                      }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                          <span style={{ fontFamily: 'monospace', fontWeight: '700', color: 'var(--text-muted)', fontSize: '0.875rem' }}>{student.rollNo}</span>
                          <span style={{ color: 'var(--text-secondary)', fontWeight: '500', fontSize: '0.875rem' }}>{student.name}</span>
                        </div>
                        <span style={{ color: 'var(--danger-color)', fontSize: '0.75rem', fontWeight: '600' }}>Absent</span>
                      </div>
                    ))}
                    {/* Manual Override Button - Helpful fall-back */}
                    <div style={{ padding: '1.25rem 1rem', background: 'rgba(59, 130, 246, 0.03)', borderTop: '1px solid var(--border-color)', textAlign: 'center' }}>
                      <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
                        Face not recognized? Use manual override as a fallback.
                      </p>
                      <button
                        onClick={() => setShowManualOverrideModal(true)}
                        style={{
                          width: '100%',
                          padding: '0.75rem',
                          background: 'transparent',
                          border: '1px dashed var(--primary-color)',
                          borderRadius: 'var(--radius-lg)',
                          color: 'var(--primary-color)',
                          fontSize: '0.813rem',
                          fontWeight: '700',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '0.5rem',
                          transition: 'all 0.2s ease'
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.background = 'rgba(59, 130, 246, 0.1)';
                          e.currentTarget.style.transform = 'translateY(-1px)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = 'transparent';
                          e.currentTarget.style.transform = 'translateY(0)';
                        }}
                      >
                        <span>✍️</span>
                        <span>Request Manual Override</span>
                      </button>
                    </div>
                  </>
                )
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Save Modal */}
      {showModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(15, 23, 42, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '1rem'
        }}>
          <div style={{
            background: 'var(--bg-card)',
            borderRadius: 'var(--radius-xl)',
            boxShadow: 'var(--shadow-lg)',
            width: '100%',
            maxWidth: '420px',
            padding: '2rem'
          }}>
            <h3 style={{
              fontSize: '1.25rem',
              fontWeight: '600',
              color: 'var(--text-primary)',
              marginBottom: '1.5rem'
            }}>
              Save Attendance Report
            </h3>

            <form onSubmit={handleConfirmSave}>
              <div style={{ marginBottom: '1rem' }}>
                <label style={{
                  display: 'block',
                  marginBottom: '0.5rem',
                  fontSize: '0.875rem',
                  fontWeight: '500',
                  color: 'var(--text-primary)'
                }}>
                  Filename
                </label>
                <input
                  type="text"
                  placeholder="e.g. DS_Lecture_10AM"
                  value={saveData.filename}
                  onChange={(e) => setSaveData({ ...saveData, filename: e.target.value })}
                  required
                  autoFocus
                  style={{
                    width: '100%',
                    padding: '0.75rem 1rem',
                    fontSize: '1rem',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    outline: 'none'
                  }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1rem' }}>
                <div>
                  <label style={{
                    display: 'block',
                    marginBottom: '0.5rem',
                    fontSize: '0.875rem',
                    fontWeight: '500',
                    color: 'var(--text-primary)'
                  }}>
                    Course ID
                  </label>
                  <input
                    type="text"
                    placeholder="CS101"
                    value={saveData.course}
                    onChange={(e) => setSaveData({ ...saveData, course: e.target.value })}
                    required
                    style={{
                      width: '100%',
                      padding: '0.75rem 1rem',
                      fontSize: '1rem',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-md)',
                      outline: 'none'
                    }}
                  />
                </div>
                <div>
                  <label style={{
                    display: 'block',
                    marginBottom: '0.5rem',
                    fontSize: '0.875rem',
                    fontWeight: '500',
                    color: 'var(--text-primary)'
                  }}>
                    Hour
                  </label>
                  <input
                    type="text"
                    placeholder="1"
                    value={saveData.hour}
                    onChange={(e) => setSaveData({ ...saveData, hour: e.target.value })}
                    required
                    style={{
                      width: '100%',
                      padding: '0.75rem 1rem',
                      fontSize: '1rem',
                      border: '1px solid var(--border-color)',
                      borderRadius: 'var(--radius-md)',
                      outline: 'none'
                    }}
                  />
                </div>
              </div>

              <div style={{ marginBottom: '1.5rem' }}>
                <label style={{
                  display: 'block',
                  marginBottom: '0.5rem',
                  fontSize: '0.875rem',
                  fontWeight: '500',
                  color: 'var(--text-primary)'
                }}>
                  Type
                </label>
                <select
                  value={saveData.type}
                  onChange={(e) => setSaveData({ ...saveData, type: e.target.value })}
                  style={{
                    width: '100%',
                    padding: '0.75rem 1rem',
                    fontSize: '1rem',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    outline: 'none',
                    background: 'white'
                  }}
                >
                  <option value="Lecture">Lecture</option>
                  <option value="Lab">Lab</option>
                  <option value="Exam">Exam</option>
                </select>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  style={{
                    flex: 1,
                    padding: '0.75rem',
                    background: 'var(--bg-hover)',
                    border: '1px solid var(--border-color)',
                    borderRadius: 'var(--radius-md)',
                    fontSize: '0.938rem',
                    fontWeight: '500',
                    color: 'var(--text-primary)',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{
                    flex: 1,
                    padding: '0.75rem',
                    background: 'var(--primary-color)',
                    border: 'none',
                    borderRadius: 'var(--radius-md)',
                    fontSize: '0.938rem',
                    fontWeight: '500',
                    color: 'white',
                    cursor: 'pointer'
                  }}
                >
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Override Modal */}
      {showManualOverrideModal && (
        <ManualOverrideModal
          absentStudents={absentStudents}
          onClose={() => setShowManualOverrideModal(false)}
          onSubmit={handleManualOverrideSubmit}
          classInfo={{
            className,
            subject: saveData.course || className,
            date: new Date().toLocaleDateString()
          }}
          isSubmitting={isSubmittingOverride}
        />
      )}
    </div>
  );
};

export default LiveAttendance;