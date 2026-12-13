import fs from 'fs';
import path from 'path';
import axios from 'axios';
import FormData from 'form-data';

// URL of the local Cloudflare Pages Function (start with: npx wrangler pages dev .)
const url = "http://localhost:8788/api/process-file";

// File to be uploaded
const filePath = path.resolve("os.pdf"); 

// Subject parameter
const subject = "operating system";

// Function to upload the file
async function uploadFile() {
  // Check if the file exists
  if (!fs.existsSync(filePath)) {
    console.log("File not found.");
    return;
  }

  // Create FormData instance
  const formData = new FormData();
  formData.append("file", fs.createReadStream(filePath));
  formData.append("subject", subject);

  try {
    // Send the POST request
    const response = await axios.post(url, formData, {
      headers: {
        ...formData.getHeaders(),
      },
    });

    
    console.log("Response Text:", response.data);
  } catch (error) {
    console.error("Error:", error);
  }
}

// Call the uploadFile function
uploadFile();
