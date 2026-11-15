import os
import sqlite3
import uuid

from flask import (
    Flask,
    render_template,
    request,
    jsonify,
    send_from_directory
)

from werkzeug.utils import secure_filename


app = Flask(__name__)

DATABASE = os.path.join(app.root_path, "eduversion.db")
UPLOAD_FOLDER = os.path.join(app.root_path, "uploads")

app.config["UPLOAD_FOLDER"] = UPLOAD_FOLDER
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024

ALLOWED_EXTENSIONS = {
    "pdf", "doc", "docx", "ppt", "pptx"
}

os.makedirs(UPLOAD_FOLDER, exist_ok=True)


def get_database():
    connection = sqlite3.connect(DATABASE)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database():
    connection = get_database()

    connection.execute("""
        CREATE TABLE IF NOT EXISTS materials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            course TEXT NOT NULL,
            subject TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)

    columns = [
        row["name"]
        for row in connection.execute(
            "PRAGMA table_info(materials)"
        ).fetchall()
    ]

    if "is_archived" not in columns:
        connection.execute("""
            ALTER TABLE materials
            ADD COLUMN is_archived INTEGER NOT NULL DEFAULT 0
        """)

    connection.execute("""
        CREATE TABLE IF NOT EXISTS material_versions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            material_id INTEGER NOT NULL,
            version_number TEXT NOT NULL,
            change_description TEXT,
            filename TEXT,
            filepath TEXT,
            is_active INTEGER DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (material_id)
                REFERENCES materials(id)
        )
    """)

    connection.commit()
    connection.close()


def allowed_file(filename):
    return (
        "." in filename
        and filename.rsplit(".", 1)[1].lower() in ALLOWED_EXTENSIONS
    )


def next_version_number(current):
    parts = str(current or "1.0").split(".")

    last = len(parts) - 1

    try:
        parts[last] = str(int(parts[last]) + 1)
    except ValueError:
        return "1.1"

    return ".".join(parts)


def save_new_version(
    connection,
    material_id,
    uploaded_file,
    version,
    description
):
    safe_filename = secure_filename(uploaded_file.filename)

    if not safe_filename:
        raise ValueError("Invalid filename.")

    saved_filename = (
        f"material_{material_id}_{uuid.uuid4().hex}_{safe_filename}"
    )

    filepath = os.path.join(UPLOAD_FOLDER, saved_filename)

    uploaded_file.save(filepath)

    try:
        connection.execute("""
            UPDATE material_versions
            SET is_active = 0
            WHERE material_id = ?
        """, (material_id,))

        connection.execute("""
            INSERT INTO material_versions (
                material_id,
                version_number,
                change_description,
                filename,
                filepath,
                is_active
            )
            VALUES (?, ?, ?, ?, ?, 1)
        """, (
            material_id,
            version,
            description,
            safe_filename,
            saved_filename
        ))

    except Exception:
        if os.path.exists(filepath):
            os.remove(filepath)
        raise

    return saved_filename


@app.route("/")
def home():
    return render_template("index.html")


# GET ACTIVE MATERIALS
@app.route("/api/materials", methods=["GET"])
def get_materials():
    connection = get_database()

    rows = connection.execute("""
        SELECT
            m.id,
            m.title,
            m.course,
            m.subject,
            v.id AS version_id,
            v.version_number,
            v.change_description,
            v.filename,
            v.filepath,
            v.is_active,
            v.created_at
        FROM materials AS m
        LEFT JOIN material_versions AS v
            ON m.id = v.material_id
        WHERE (v.is_active = 1 OR v.id IS NULL)
            AND m.is_archived = 0
        ORDER BY m.id DESC
    """).fetchall()

    connection.close()

    return jsonify([dict(row) for row in rows])


# GET ARCHIVED MATERIALS
@app.route("/api/materials/archived", methods=["GET"])
def get_archived_materials():
    connection = get_database()

    try:
        rows = connection.execute("""
            SELECT
                m.id,
                m.title,
                m.course,
                m.subject,
                v.id AS version_id,
                v.version_number,
                v.change_description,
                v.filename,
                v.filepath,
                v.is_active,
                v.created_at
            FROM materials AS m
            LEFT JOIN material_versions AS v
                ON m.id = v.material_id
            WHERE m.is_archived = 1
                AND (v.is_active = 1 OR v.id IS NULL)
            ORDER BY m.id DESC
        """).fetchall()

        return jsonify([dict(row) for row in rows])

    except Exception:
        app.logger.exception("Could not fetch archived materials.")
        return jsonify({
            "error": "Could not fetch archived materials."
        }), 500

    finally:
        connection.close()


# ARCHIVE MATERIAL
@app.route("/api/materials/<int:material_id>/archive", methods=["POST"])
def archive_material(material_id):
    connection = get_database()

    try:
        cursor = connection.execute("""
            UPDATE materials
            SET is_archived = 1
            WHERE id = ?
        """, (material_id,))

        if cursor.rowcount == 0:
            return jsonify({"error": "Material not found."}), 404

        connection.commit()

        return jsonify({
            "message": "Material archived successfully!"
        })

    except Exception:
        connection.rollback()
        app.logger.exception("Could not archive material.")

        return jsonify({
            "error": "Could not archive material."
        }), 500

    finally:
        connection.close()


# RESTORE MATERIAL
@app.route("/api/materials/<int:material_id>/restore", methods=["POST"])
def restore_material(material_id):
    connection = get_database()

    try:
        cursor = connection.execute("""
            UPDATE materials
            SET is_archived = 0
            WHERE id = ?
        """, (material_id,))

        if cursor.rowcount == 0:
            return jsonify({"error": "Material not found."}), 404

        connection.commit()

        return jsonify({
            "message": "Material restored successfully!"
        })

    except Exception:
        connection.rollback()
        app.logger.exception("Could not restore material.")

        return jsonify({
            "error": "Could not restore material."
        }), 500

    finally:
        connection.close()


# UPLOAD NEW MATERIAL
@app.route("/api/materials", methods=["POST"])
def add_material():
    title = request.form.get("title", "").strip()
    course = request.form.get("course", "").strip()
    subject = request.form.get("subject", "").strip()
    version = request.form.get("version", "1.0").strip()
    description = request.form.get("description", "").strip()

    uploaded_file = request.files.get("file")

    if not title or not course or not subject:
        return jsonify({
            "error": "Please enter the title, course, and subject."
        }), 400

    if not version:
        return jsonify({
            "error": "Please enter a version number."
        }), 400

    if not uploaded_file or uploaded_file.filename == "":
        return jsonify({"error": "Please select a file."}), 400

    if not allowed_file(uploaded_file.filename):
        return jsonify({
            "error": "Only PDF, DOC, DOCX, PPT, and PPTX files are allowed."
        }), 400

    connection = get_database()
    filepath = None

    try:
        # Prevent accidental duplicate materials.
        existing = connection.execute("""
            SELECT id
            FROM materials
            WHERE LOWER(TRIM(title)) = LOWER(TRIM(?))
              AND LOWER(TRIM(course)) = LOWER(TRIM(?))
              AND LOWER(TRIM(subject)) = LOWER(TRIM(?))
              AND is_archived = 0
            LIMIT 1
        """, (title, course, subject)).fetchone()

        if existing:
            return jsonify({
                "error": "This material already exists. Choose Add New Version instead."
            }), 409

        cursor = connection.execute("""
            INSERT INTO materials (title, course, subject)
            VALUES (?, ?, ?)
        """, (title, course, subject))

        material_id = cursor.lastrowid

        safe_filename = secure_filename(uploaded_file.filename)

        if not safe_filename:
            raise ValueError("Invalid filename.")

        saved_filename = f"material_{material_id}_{safe_filename}"
        filepath = os.path.join(UPLOAD_FOLDER, saved_filename)

        uploaded_file.save(filepath)

        connection.execute("""
            INSERT INTO material_versions (
                material_id,
                version_number,
                change_description,
                filename,
                filepath,
                is_active
            )
            VALUES (?, ?, ?, ?, ?, 1)
        """, (
            material_id,
            version,
            description,
            safe_filename,
            saved_filename
        ))

        connection.commit()

        return jsonify({
            "message": "Teaching material uploaded successfully!",
            "id": material_id
        }), 201

    except Exception as e:
        connection.rollback()

        if filepath and os.path.exists(filepath):
            os.remove(filepath)

        app.logger.exception("Could not save teaching material.")

        return jsonify({
            "error": str(e)
            }), 500

    finally:
        connection.close()


# DOWNLOAD FILE
@app.route("/uploads/<path:filename>")
def download_file(filename):
    return send_from_directory(
        app.config["UPLOAD_FOLDER"],
        filename,
        as_attachment=True
    )


# GET VERSION HISTORY
@app.route("/api/materials/<int:material_id>/versions", methods=["GET"])
def get_version_history(material_id):
    connection = get_database()

    try:
        versions = connection.execute("""
            SELECT
                id,
                material_id,
                version_number,
                change_description,
                filename,
                filepath,
                is_active,
                created_at
            FROM material_versions
            WHERE material_id = ?
            ORDER BY id DESC
        """, (material_id,)).fetchall()

        return jsonify([dict(version) for version in versions])

    except Exception:
        app.logger.exception("Could not fetch material versions.")

        return jsonify({
            "error": "Could not fetch versions."
        }), 500

    finally:
        connection.close()


# ADD NEW VERSION
@app.route("/api/materials/<int:material_id>/versions", methods=["POST"])
def add_new_version(material_id):
    version = request.form.get("version", "").strip()
    description = request.form.get("description", "").strip()

    uploaded_file = request.files.get("file")

    if not version:
        return jsonify({
            "error": "Enter a version number."
        }), 400

    if not uploaded_file or uploaded_file.filename == "":
        return jsonify({
            "error": "Please select a file."
        }), 400

    if not allowed_file(uploaded_file.filename):
        return jsonify({
            "error": "Unsupported file format."
        }), 400

    connection = get_database()

    try:
        material = connection.execute("""
            SELECT id
            FROM materials
            WHERE id = ?
        """, (material_id,)).fetchone()

        if material is None:
            return jsonify({
                "error": "Material not found."
            }), 404

        save_new_version(
            connection,
            material_id,
            uploaded_file,
            version,
            description
        )

        connection.commit()

        return jsonify({
            "message": "New version uploaded successfully!"
        }), 201

    except Exception:
        connection.rollback()
        app.logger.exception("Version upload failed.")

        return jsonify({
            "error": "Could not upload the new version."
        }), 500

    finally:
        connection.close()


# SUBJECT ANALYTICS
@app.route("/api/analytics/subjects", methods=["GET"])
def get_subject_analytics():
    connection = get_database()

    try:
        results = connection.execute("""
            SELECT subject, COUNT(*) AS total
            FROM materials
            WHERE is_archived = 0
            GROUP BY subject
            ORDER BY total DESC
        """).fetchall()

        return jsonify([dict(row) for row in results])

    finally:
        connection.close()


# RECENT ACTIVITY
@app.route("/api/activity", methods=["GET"])
def get_recent_activity():
    connection = get_database()

    try:
        activities = connection.execute("""
            SELECT
                m.title,
                m.course,
                m.subject,
                v.version_number,
                v.created_at
            FROM material_versions AS v
            JOIN materials AS m
                ON m.id = v.material_id
            ORDER BY v.id DESC
            LIMIT 10
        """).fetchall()

        return jsonify([dict(row) for row in activities])

    except Exception:
        app.logger.exception("Could not fetch recent activity.")

        return jsonify({
            "error": "Could not fetch activity."
        }), 500

    finally:
        connection.close()


# EDIT MATERIAL
@app.route("/api/materials/<int:material_id>", methods=["PUT"])
def edit_material(material_id):
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "error": "Invalid request data."
        }), 400

    title = data.get("title")
    course = data.get("course")
    subject = data.get("subject")

    if not all(
        isinstance(value, str)
        for value in [title, course, subject]
    ):
        return jsonify({
            "error": "Please enter valid text details."
        }), 400

    title = title.strip()
    course = course.strip()
    subject = subject.strip()

    if not title or not course or not subject:
        return jsonify({
            "error": "Title, course and subject are required."
        }), 400

    connection = get_database()

    try:
        result = connection.execute("""
            UPDATE materials
            SET title = ?, course = ?, subject = ?
            WHERE id = ?
        """, (title, course, subject, material_id))

        if result.rowcount == 0:
            return jsonify({
                "error": "Material not found."
            }), 404

        connection.commit()

        return jsonify({
            "message": "Material details updated successfully!"
        }), 200

    except Exception:
        connection.rollback()
        app.logger.exception("Material update failed.")

        return jsonify({
            "error": "Could not update material details."
        }), 500

    finally:
        connection.close()


# DELETE MATERIAL
@app.route("/api/materials/<int:material_id>", methods=["DELETE"])
def delete_material(material_id):
    connection = get_database()

    try:
        material = connection.execute(
            "SELECT id FROM materials WHERE id = ?",
            (material_id,)
        ).fetchone()

        if material is None:
            return jsonify({
                "error": "Material not found."
            }), 404

        versions = connection.execute("""
            SELECT filepath
            FROM material_versions
            WHERE material_id = ?
        """, (material_id,)).fetchall()

        connection.execute("""
            DELETE FROM material_versions
            WHERE material_id = ?
        """, (material_id,))

        connection.execute("""
            DELETE FROM materials
            WHERE id = ?
        """, (material_id,))

        connection.commit()

        for version in versions:
            filename = version["filepath"]

            if filename:
                safe_filename = os.path.basename(filename)

                file_path = os.path.join(
                    UPLOAD_FOLDER,
                    safe_filename
                )

                if os.path.isfile(file_path):
                    os.remove(file_path)

        return jsonify({
            "message": "Material deleted successfully!"
        }), 200

    except Exception:
        connection.rollback()
        app.logger.exception("Material deletion failed.")

        return jsonify({
            "error": "Could not delete material."
        }), 500

    finally:
        connection.close()


# FILE SIZE ERROR
@app.errorhandler(413)
def file_too_large(error):
    return jsonify({
        "error": "File too large! Maximum allowed size is 16 MB."
    }), 413


initialize_database()


if __name__ == "__main__":
    print("EduVersion database initialized successfully!")
    app.run(debug=False)